// Vdex for Organisations: the shell (docs/organisations-design.md §5.6, §15.3, §25.14). On a device that is in a team
// it puts the switch between "My Vdex" and the team in the top bar and in the menu, makes the drum of sections for
// whichever of the two shows, keeps the team's own tab memory, puts unread counts on the tabs, and is what pages and
// the other organisation modules reach the team through: window.vdexTeam, and window.logiHook for the places a
// start-up page offers without knowing who fills them.
//
// The store decides which space shows (js/store.js showSpace): it also goes back to the person's own by itself on a
// restore, the sample data and an erase. So the drum is never rebuilt where the switch is pressed, only where the
// store says the space changed (follow(), below), and the two can not disagree.
import { h, sheet, toast, announce } from '../util.js';
import * as U from '../util.js';
import * as store from '../store.js';
import { tourActive } from '../tour.js';
import { commitDraft } from '../callsheet.js';
import * as api from './api.js';
import * as space from './space.js';
import * as outbox from './outbox.js';
import * as live from './live.js';
import { CacheError, open as openCache } from './idb.js';
import { guestsEnding } from './log.js';
import { STORAGE, TEAM_TABS, TAB_PAGE, TIMES, ROOM_GENERAL, roomOfBooking } from './proto.js';
import { css, maySell, STOPPED } from './where.js';
import { bookingForm } from './form-merge.js';
import * as lock from '../lock.js';
import { LOCK, lockShut as lockShutFor } from './proto.js';   // the enforced device lock (B5d, §15.21)
export { css };

// (a page open since before util.js had icon() shows the signs of then; no await while loading, as in js/favs.js)
const icon = U.icon || (n => ({ team: '🤝', person: '◉', radio: '●', 'radio-off': '○' }[n] || (MINE[n] || {}).icon || ''));
const drumOf = window.logiShell;
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked storage */ } } };
const wait = ms => new Promise(r => setTimeout(r, ms));
// The app is drawn and nothing is over it (a sheet, a walkthrough, the menu, the lock): the moment for a word of ours.
async function clear() { for (;;) { const app = document.getElementById('app'); if (window.logiGo && app && !app.inert) return; await wait(250); } }
const MISSING = 'could not be loaded. Check the connection and try again.';

let team = null;            // the Team open on this device (js/org/space.js)
let drumFor = 'personal';   // whose sections the drum holds: js/app.js makes the personal one itself
let switching = false;      // this module is changing the space right now
let offs = [];              // what to undo when the team is let go
let tbCardsOff = null, tbCardsN = 0;   // the managers' cards drawn in Team Budget's section now, and which draw asked last
const tbCardsStop = () => { const off = tbCardsOff; tbCardsOff = null; tbCardsN++; if (off) try { off(); } catch { /* gone */ } };
let sw = null, popup = null, rows = [], paused = false;
let outSheet = null, checking = false;   // the out-of-team sheet on show; a "Check again" of this tab under way
const name = () => (team && team.name) || 'Your team';
const shown = () => !!team && !!(store.spaceShown ? store.spaceShown() : null) && store.spaceShown() === team.id;
// The device lock rule (B5d, §15.21): the team is closed on this device while it lacks what the rule asks and the day of
// grace is over. Decided here, at once, so a closed team never shows for a moment; js/org/devlock.js says why and fixes it.
const lockShut = () => !!team && lockShutFor(team.lock, lock.config(), Date.now());
let lockMod = null, lockTimer = 0, lockWait = null;   // lockWait: a look waiting for the app to be clear (one at a time: B5d review)
// lockLook(ask): ask, the person asked for the team (the switch); a pull, a change or the lock's event passes no `true`.
function lockLook(ask) {
  const t = team; if (!t) return;
  if (t.lockCheck) { t.lockCheck(); if (ask === true && t._.shut) t.lockAsk(); }   // (closed: nothing comes or goes; the switch asks whether the rule changed, B5d review)
  let kept = false; try { kept = !!localStorage.getItem(LOCK.key); } catch { kept = false; }
  const r = t.lock; if (!r && !kept) return;
  clearTimeout(lockTimer); if (r && Date.now() < r.at + LOCK.graceMs) lockTimer = setTimeout(() => { follow(); lockLook(); }, Math.min(r.at + LOCK.graceMs - Date.now() + 50, 6 * 3600e3));
  if (lockWait && lockWait.t === t) { lockWait.ask = lockWait.ask || ask === true; return; }
  const w = lockWait = { t, ask: ask === true }, done = () => { if (lockWait === w) lockWait = null; };
  import('./devlock.js').then(m => { lockMod = m; return clear().then(() => { done(); if (team === t) m.look(t, show, w.ask); }); }, e => { done(); console.warn('org:', e); });
}
// A device's record changed, and nothing in it that a page shows (someone's sealed favourites): no page is drawn again.
let devsWere = '';
function unseen(t, e) {
  const was = devsWere; devsWere = JSON.stringify([...t._.devs || []].map(([did, d]) => [did, d.label, d.kind, d.reads, d.lock]));
  return !!e && !e.log && (e.rids || []).every(r => String(r).startsWith('dev:')) && was === devsWere;
}
// The person's favourites here follow them between their devices (js/favs.js, js/org/favs-sync.js): looked at where this
// device keeps a list, or another of theirs has sealed one for it. Otherwise nothing is fetched.
function favLook() {
  const t = team; if (!t) return;
  let on = false; try { on = !!(localStorage.getItem('logi-team-favs') || localStorage.getItem('logi-team-favs-at')); } catch { /* blocked storage */ }
  if (!on) { const x = t._, m = x.state && x.state.members[t.me.mid]; on = !!m && !!x.devs && Object.keys(m.devices || {}).some(d => { const f = (x.devs.get(d) || {}).favs; return !!(f && f.box && f.box[x.me.did]); }); }
  if (on) import('../favs.js').then(m => { if (team === t && m.team) m.team(t); }, () => {});
}
// Why this device is out of its team, if it is: 'removed' | 'ended' | 'alert' | ''. (The engine's own word: the Team
// of §25.9 has no public member for it.)
export const goneWhy = () => (team && team._ && team._.gone) || '';

/* ------------------------------------------------ the sections ------------------------------------------------ */
// The team's sections are the personal pages' own modules, drawn on the team's database, with Team in place of Me
// (TEAM_TABS, in alphabetical order). A page the member was not given is left out; Team, Field and Settings always show.
const MINE = Object.fromEntries(drumOf.tabs().map(t => [t.id, t]));   // (this module loads while the personal sections are on the drum)
const LABEL = id => (id === 'team' ? 'Team' : (MINE[id] || {}).label || id);
let teamPage = null, tries = 0;
// The Team page is track U2's (js/pages/team.js). Where it cannot be fetched, this stands in its place and says so.
const standIn = {
  id: 'team', label: 'Team', icon: 'team',
  render(root) {
    const notes = team ? team.notices().filter(n => !n.seen) : [];
    root.append(h('div', { class: 'org-missing stack' }, h('h2', null, name()),
      outNote(),
      notes.length ? h('ul', { class: 'org-notices' }, notes.map(n => h('li', null, noticeText(n)))) : null,
      h('p', { class: 'muted', role: 'status' }, 'The Team page ' + MISSING),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { import('../pages/team.js?again=' + ++tries).then(m => { teamPage = m.team; if (drumFor === 'team') drumOf.retab(sections(), 'team'); }, () => toast('The Team page ' + MISSING)); } }, 'Try again'))));
  },
};
// A notice in words, whatever its kind: one that carries its own text says that; one about history names the member
// whose device signed it (rulings: one member's device never raises the history alert, it is told this way); one
// this build has no words for is still shown, never dropped (the Team page, track U2's, words each kind fully).
const who = mid => { const m = team && mid ? team.member(mid) : null; return (m && (m.name || m.email)) || ''; };
const history = n => { const w = who(n.mid); return `${w || 'A member'}’s device and this device do not agree about the team’s history. If ${w || 'they'} did not do this on purpose, tell your admin.`; };
export const noticeText = n => (n && typeof n.text === 'string' && n.text.trim()) || (n && n.kind === 'history' && history(n))
  || `Your team has a notice for you (${String((n && n.kind) || 'notice')}). Open the Team page to read it.`;
// Team Budget (§15.17) shows for those who hold the Money page. (A track that adds what others see there, an expense
// claim of their own, widens this one test.)
const budgetFor = t => !!t && t.can('money');
const LOAD = {
  bookings: () => import('../pages/bookings.js').then(m => m.bookings),
  crew: () => import('../pages/crew.js').then(m => m.crew),
  gear: () => import('../pages/gear.js').then(m => m.gear),
  venues: () => import('../pages/venues.js').then(m => m.venues),
  insurance: () => import('../pages/insurance.js').then(m => m.insurance),
  team: () => (teamPage ? Promise.resolve(teamPage) : import('../pages/team.js').then(m => (teamPage = m.team), () => standIn)),
  field: () => import('../pages/field.js').then(m => m.field),
  tcnotes: () => import('../pages/tcnotes.js').then(m => m.tcnotes),
  settings: () => import('../pages/settings.js').then(m => m.settings),
  budget: () => import('./tbudget-ui.js').then(m => m.page),   // (Team Budget, §15.17)
};
// The pages already here go with their sections: a drum made again draws the page at once, where one fetched again would
// be drawn a moment later, under a press begun in between.
const here = {};
const sections = () => TEAM_TABS.filter(id => (id === 'budget' ? !!LOAD.budget && budgetFor(team) : !TAB_PAGE[id] || team.can(TAB_PAGE[id]))).map(id => ({ id, label: LABEL(id), icon: icon(id, 'key'), page: here[id], load: () => LOAD[id]().then(p => { if (p !== standIn) here[id] = p; return p; }) }));
// The team's tab memory is by section id (`logi-team-tab`); the personal space keeps its own in `logi-tab`, also by
// section id (js/app.js reads an older number as the id it stood for).
drumOf.onShow(id => { if (drumFor === 'team') ls.set(STORAGE.tab, id); });

// follow(): the drum, the switch and the counts as the store now has it. Called on the store's 'space' event and
// whenever the team says something changed.
function follow() {
  if (shown() && lockShut()) { switching = true; try { space.show(false); } finally { switching = false; } lockLook(); return; }   // (closed on this device: B5d)
  const on = shown(), want = on ? 'team' : 'personal';
  if (want !== drumFor) {
    drumFor = want;
    // On the section it was left on, else Bookings, else Team (which always shows): never on whatever happens to stand
    // first on the drum, which is alphabetical (a member without Bookings would open on Budget, Crew or Field).
    if (on) { const list = sections(); drumOf.retab(list, [ls.get(STORAGE.tab), 'bookings'].find(id => id && list.some(t => t.id === id)) || 'team'); } else drumOf.personal();
    if (on) lastWeek();
    dispatchEvent(new Event('org-change'));               // Settings → Account says which is showing
  } else if (on) unpressed(retab);
  // The store went back to the person's own Vdex by itself (a restore, the sample data): the mark says so too.
  if (!on && team && !switching) { let m = null; try { m = JSON.parse(ls.get(STORAGE.space)); } catch { m = null; } if (m && m.show === 'team') { switching = true; try { space.show(false); } finally { switching = false; } } }
  paint();
}
// The member's pages changed (a page given or taken away): the drum is made again, on the section it was on. Not under
// a press: the drum made again draws the page again, and the pressed control would go with its click (unpressed).
function retab() {
  if (drumFor !== 'team' || !shown()) return;
  const now = sections(), had = drumOf.tabs();
  if (now.map(t => t.id).join() !== had.map(t => t.id).join()) { const at = drumOf.current(); drumOf.retab(now, now.some(t => t.id === at) ? at : 'team'); paint(); }
}
store.subscribe(reason => { if (reason === 'space') follow(); });

// window.logiGo(id) of a section that is not on the team's drum stays where it is (js/app.js) and says why.
function wrapGo() {
  const go = window.logiGo;
  if (!go) { setTimeout(wrapGo, 200); return; }
  if (go.org) return;
  window.logiGo = i => { if (typeof i === 'string' && drumFor === 'team' && team && !drumOf.tabs().some(t => t.id === i)) toast(`${LABEL(i)} isn't part of ${name()} for you.`); return go(i); };
  window.logiGo.org = true;
}

/* ------------------------------------------------ unread counts ------------------------------------------------ */
// What is unread: { n, mention } for a room; with none, the totals, with `bookings`, the part of n that is in booking
// chats. The chat's own count once js/org/chat.js has arrived (it leaves out a booking that has left the lists, and a
// room of a page this member lacks); until then, a sum of what the device holds by the same rules: General, and the
// chat of a booking in the lists for a member with Bookings.
function unread(room) {
  const c = parts.chat && parts.chat.mod;
  if (c && c.unread) { try { return c.unread(room); } catch (e) { console.warn('org:', e); } }
  const live = new Set(team && team.can('bookings') ? (team.db.bookings || []).map(roomOf).filter(Boolean) : []);
  const all = team ? team.rooms().filter(r => r.room === ROOM_GENERAL || live.has(r.room)) : [];
  if (room) { const r = all.find(x => x.room === room); return { n: r ? r.n : 0, mention: !!(r && r.mention) }; }
  return { n: all.reduce((s, r) => s + r.n, 0), mention: all.some(r => r.mention && r.n), bookings: all.filter(r => r.room !== ROOM_GENERAL).reduce((s, r) => s + r.n, 0) };
}
// How many bookings wait for the admin to archive them (js/org/archive.js; 0 for a member, and before it has arrived).
function due() { const a = parts.archive && parts.archive.mod; try { return (a && a.waiting && Number(a.waiting())) || 0; } catch (e) { console.warn('org:', e); return 0; } }
const roomOf = b => { const k = team && b && team._.ridKey.get('booking:' + b.id); return k ? roomOfBooking(k) : ''; };

/* ------------------------------------------------ the switch ------------------------------------------------ */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function paint() {
  if (!team || !sw) return;
  const on = drumFor === 'team', label = on ? name() : 'My Vdex', u = unread(), waiting = team.pending().n;
  const unseen = team.notices().filter(n => !n.seen).length;
  const notes = [signedOut() ? (stopped() ? `Your company has stopped your access to ${name()}` : `This device is signed out of ${name()}: sign in again`) : '', !on && u.n ? `${name()} has ${plural(u.n, 'unread message')}` : '', waiting ? `${plural(waiting, 'change')} waiting to be sent` : '', unseen ? `${plural(unseen, 'notice')} to read on the Team page` : ''].filter(Boolean);
  sw.querySelector('.org-switch-chip').textContent = [...label.trim()][0] || '?';
  sw.querySelector('.org-switch-name').textContent = label;
  sw.querySelector('.org-switch-dot').hidden = !notes.length;
  const words = [`Showing ${label}. Switch between My Vdex and ${name()}`, ...notes].join('. ');
  sw.setAttribute('aria-label', words); sw.title = words;
  for (const [row, which] of rows) {
    const here = (which === 'team') === on;
    row.querySelector('.menu-name').textContent = which === 'team' ? name() : 'My Vdex';
    row.querySelector('.menu-sub').textContent = here ? 'Showing now' : which === 'team' ? `Your team${u.n ? ': ' + plural(u.n, 'unread message') : ''}` : 'Your own bookings, crew and equipment';
    row.setAttribute('aria-current', here ? 'true' : 'false');
  }
  if (on) { teamBadge(u.n, due()); drumOf.badge('bookings', u.bookings ? String(u.bookings) : null); }
  drawLine();
}
// The Team tab: its unread messages as a number, or a dot while bookings wait to be archived (§14.2); its name says both.
function teamBadge(n, waits) {
  drumOf.badge('team', n ? String(n) : waits ? '•' : null);
  const i = drumOf.tabs().findIndex(t => t.id === 'team'), el = document.querySelectorAll('#rolodex .ring .tab')[i];
  if (waits && el) el.setAttribute('aria-label', `${LABEL('team')}${n ? `, ${n} unread` : ''}, ${waits === 1 ? '1 booking is' : `${waits} bookings are`} ready to archive, section ${i + 1} of ${drumOf.tabs().length}`);
}
function closePopup(focus) {
  if (!popup) return;
  popup.off(); popup.el.remove(); popup = null;
  if (sw) { sw.setAttribute('aria-expanded', 'false'); if (focus) sw.focus(); }
}
async function openPopup() {
  if (popup) return closePopup(true);
  await css('shell');
  if (popup || !sw || !team) return;
  const on = drumFor === 'team';
  const item = (which, label) => h('button', { class: 'org-menu-item', type: 'button', role: 'menuitemradio', 'aria-checked': String((which === 'team') === on), onclick: () => { closePopup(true); show(which); } },
    h('span', { class: 'org-menu-mark', 'aria-hidden': 'true' }, (which === 'team') === on ? icon('radio') : icon('radio-off')), h('span', { class: 'org-menu-name' }, label));
  const el = h('div', { class: 'org-menu', role: 'menu', 'aria-label': 'Which Vdex to show' }, item('personal', 'My Vdex'), item('team', name()));
  const items = () => [...el.querySelectorAll('button')];
  // The keys are the menu's own: the arrows move between its two items (the drum behind does not turn), Escape and Tab close it.
  el.addEventListener('keydown', e => {
    const list = items(), at = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePopup(true); }
    else if (e.key === 'Tab') closePopup(true);
    else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); list[e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (at + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length].focus(); }
  });
  const away = e => { if (!el.contains(e.target) && !sw.contains(e.target)) closePopup(false); }, gone = () => closePopup(false);
  document.addEventListener('pointerdown', away, true); addEventListener('blur', gone); addEventListener('resize', gone); addEventListener('scroll', gone, { passive: true });
  popup = { el, off() { document.removeEventListener('pointerdown', away, true); removeEventListener('blur', gone); removeEventListener('resize', gone); removeEventListener('scroll', gone); } };
  document.body.append(el);
  // Under the switch, and never off the side of a narrow screen.
  const r = sw.getBoundingClientRect(), w = el.offsetWidth;
  el.style.top = `${Math.round(r.bottom + 6)}px`; el.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - w - 8)))}px`;
  sw.setAttribute('aria-expanded', 'true');
  (items().find(b => b.getAttribute('aria-checked') === 'true') || items()[0]).focus();
}
function drawSwitch() {
  const top = document.querySelector('header.top'), before = document.getElementById('topSearch');
  if (!top || sw) return;
  sw = h('button', { id: 'orgSwitch', class: 'cloud org-switch', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openPopup() },
    h('span', { class: 'org-switch-chip', 'aria-hidden': 'true' }), h('span', { class: 'org-switch-name' }), h('span', { class: 'org-switch-dot', 'aria-hidden': 'true', hidden: true }));
  top.insertBefore(sw, before);
  // The same two in the menu behind the hamburger (js/menu.js closes the menu before a row does its work).
  const list = document.querySelector('#menu .menu-list');
  const row = (which, ico) => h('button', { id: 'org-row-' + which, class: 'menu-row org-row', type: 'button', onclick: () => show(which) }, h('span', { class: 'menu-ico', 'aria-hidden': 'true' }, ico), h('span', null, h('span', { class: 'menu-name' }), h('span', { class: 'menu-sub' })));
  rows = [[row('personal', icon('person', 'key')), 'personal'], [row('team', icon('team', 'key')), 'team']];
  if (list) list.prepend(...rows.map(r => r[0]));
}

/* ------------------------------------------------ switching ------------------------------------------------ */
const TYPED = 'form, textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])';
const backs = () => [...document.querySelectorAll('.sheet-back')];
// Open sheets are closed; one that holds something typed or chosen asks first. → false: the person went back to it.
async function closeSheets(where) {
  const kept = backs().filter(b => b.hasAttribute('data-keeps') || b.querySelector(TYPED));
  if (kept.length) {
    const top = kept[kept.length - 1], title = top.querySelector('.sheet').getAttribute('aria-label') || 'the form';
    const go = await new Promise(res => {
      let answer = false;
      const ask = sheet('A form is still open', h('div', { class: 'stack' },
        h('p', null, `Switching to ${where} closes “${title}”, and anything typed in it that is not saved would be lost.`),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => ask.close() }, 'Back to the form'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { answer = true; ask.close(); } }, 'Discard'))), { onClose: () => res(answer) });
    });
    if (!go) { const first = [...top.querySelectorAll('.sheet-body input:not([type=hidden]), .sheet-body textarea, .sheet-body select, .sheet-body button')].find(el => el.offsetParent !== null && !el.disabled); if (first) first.focus(); return false; }
  }
  for (let i = 0; i < 8 && backs().length; i++) { const all = document.querySelectorAll('.sheet'), x = all[all.length - 1].querySelector('.sheet-tools button:last-child'); if (!x) break; x.click(); }
  return !backs().length;
}
// show('personal' | 'team') → Promise of true once that space shows, false where it was refused or given up. The
// order matters (§5.6): a box that saves a moment after it is left must write into the space it was typed in.
let going = null;
export function show(to) { return going || (going = go(to).finally(() => { going = null; })); }
async function go(to) {
  if (!team) return false;
  const on = to === 'team', where = on ? name() : 'My Vdex';
  if (shown() === on) return true;
  if (on && lockShut()) { lockLook(true); return false; }   // (closed on this device until its lock keeps to the team's rule: B5d)
  if (tourActive()) { toast('Finish or close the walkthrough first, then switch.'); return false; }             // 1
  closePopup(false);
  if (!(await closeSheets(where))) return false;                                                                // 2
  const at = document.activeElement; if (at && at !== document.body && at.blur) at.blur();                     // 3
  await wait(0);
  try { commitDraft(); } catch (e) { console.warn('org:', e); }                                                 // 4
  if (document.querySelector('.prompter')) { try { (await import('../prompter.js')).closePrompter(); } catch { /* not open after all */ } }
  // a timecode link ends before the switch (js/pages/tcnotes.js flags that link.js is loaded: never fetched here for nothing)
  if (window.vdexLinkLoaded) { try { const l = await import('../link.js'); if (l.link.status !== 'idle') l.unlink(true); } catch { /* no link to close */ } }
  if (window.logiSearch) window.logiSearch.close(true);                                                         // 5
  if (!team) return false;
  switching = true; try { space.show(on); } finally { switching = false; }      // the store says 'space': follow() makes the drum
  announce(`Now showing ${where}`);                                                                             // 6
  if (sw) sw.focus();
  return true;
}

/* ------------------------------------------ what the other tracks fill ------------------------------------------ */
// Track C's modules (js/org/chat.js, js/org/archive.js). Each is fetched once; where it cannot be, the place it was
// to fill says so, with a way to try again.
const parts = {};
const part = which => parts[which] || (parts[which] = (which === 'chat' ? import('./chat.js') : import('./archive.js')).catch(() => import(`./${which}.js?again=${++tries}`)).then(m => { parts[which].mod = m; begin(which, m); paint(); return m; }, e => { delete parts[which]; throw e; }));
// Each module's start() is called once for a team that is open: when the team opens, or when the module arrives later.
const begun = {};
function begin(which, m) { if (!team || begun[which] === team || !m.start) return; begun[which] = team; try { Promise.resolve(m.start()).catch(e => console.warn('org:', e)); } catch (e) { console.warn('org:', e); } }
// When the team opens both are fetched; one that cannot be is asked for again on its own (at the team's next sync,
// when the connection is back, and after 2 s, 4 s, … at most a minute), so its start() and the chat's own counts
// follow without anyone opening a chat.
function fetchParts(t) {
  let wait = 2000, timer = 0;
  const go = () => {
    clearTimeout(timer); if (team !== t) return;
    Promise.all(['chat', 'archive'].map(which => part(which).then(m => begin(which, m)))).then(() => off(), () => { if (team === t) { clearTimeout(timer); timer = setTimeout(go, wait); wait = Math.min(wait * 2, 60000); } });
  };
  const stop = t.on('sync', go), off = () => { clearTimeout(timer); removeEventListener('online', go); stop(); };
  addEventListener('online', go); offs.push(off);
  go();
}
const WHAT = { chat: 'The chat', archive: 'The archive' };
function missing(el, which, again) {
  el.replaceChildren(h('p', { class: 'org-missing muted', role: 'status' }, `${WHAT[which]} ${MISSING} `, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { el.replaceChildren(); again(); } }, 'Try again')));
}
// A place a module fills: → destroy(), which also stops a module that has not arrived yet from drawing.
function slot(which, el, fill) {
  let gone = false, undo = null;
  const draw = () => part(which).then(m => { if (!gone) undo = fill(m); }, () => { if (!gone) missing(el, which, draw); });
  draw();
  return () => { gone = true; if (typeof undo === 'function') undo(); };
}
function everythingButton() {
  const el = h('span', { class: 'org-slot' });
  slot('archive', el, m => { el.replaceChildren(m.everythingButton()); });
  return el;
}
// window.logiHook(name, …): 'booking' (root, b, go) where a booking's page is drawn: the Chat button with its count,
// and the line that says when the booking will be archived; 'booking-row' (el, b) for each booking's row in the
// lists: its unread count; 'gear' (root) after the Equipment page is drawn (B3a); 'send-defaults' (part) the team's
// sending defaults for Share with crew (js/crew-link.js): { part: on }, {} where the admin chose none. Nothing while the
// personal space shows.
function hook(what, ...a) {
  try {
    if (what === 'lock-set') { const w = team && team.lock && lockMod ? lockMod.refusal(team, a[0]) : ''; if (w) { toast(w); announce(w); } return w; }   // a change in Settings → Security the team's lock rule does not allow (B5d)
    if (what === 'lock-note') return team && team.lock && lockMod ? h('p', { class: 'small warn' }, `${name()} asks every device: ` + lockMod.ruleWords(team.lock)) : null;
    if (!shown()) return;
    if (what === 'booking') {
      const [root, b] = a, room = roomOf(b); if (!root || !b) return;
      const line = h('p', { class: 'org-archive-line muted small', hidden: true });
      part('archive').then(m => { const t = m.bannerText(b); if (t) { line.textContent = t; line.hidden = false; } }, () => {});
      const u = room ? unread(room) : { n: 0 };
      // (a department's people onto its crew: B2, idea 8, while the team has departments and this member has Crew)
      const dep = team.depts && team.depts().length && team.can('crew') && team.can('edit') ? h('button', { class: 'btn ghost org-dept-add', type: 'button', onclick: () => import('./depts.js').then(d => d.addSheet(team, b), () => toast('Departments ' + MISSING)) }, 'Add a department') : null;
      const proj = h('div', { class: 'org-proj-slot' }), T0 = team;   // (its project: B4a, idea 5)
      if (store.db.projects && store.db.projects.length) import('./projects.js').then(P => { if (team === T0) proj.replaceChildren(P.line(T0, b) || ''); }, () => {});
      const tpl = h('div', { class: 'org-tpl-slot' });   // (Use a template…, Make a template…: B4a, idea 13)
      if (team.can('bookings') && team.can('edit')) import('./templates.js').then(M => { if (team === T0) tpl.replaceChildren(M.bookingButtons(T0, b) || ''); }, () => {});
      const clk = (team.me.role === 'admin' || team.me.role === 'member') && team.can('bookings') ? h('button', { class: 'btn ghost org-clink-btn', type: 'button', onclick: () => import('./clinks-ui.js').then(m => m.bookingSheet(T0, b), () => toast('Client links ' + MISSING)) }, 'Client links') : null;   // (read-only links for a client, an agency, a venue: B5a)
      root.append(h('div', { class: 'org-booking' }, line, proj, tpl, clk, room && h('button', { class: 'btn ghost org-chat-btn', type: 'button', 'aria-label': u.n ? `Chat, ${u.n} unread` : 'Chat', onclick: () => V.openChat({ room, title: b.title || 'Booking' }) }, 'Chat', h('span', { class: 'chip-n', 'aria-hidden': 'true' }, u.n ? String(u.n) : '')), dep));
      unitOn(root.querySelector('.org-booking'), b);   // (each shoot day's chat: B5b)
      clashOn(root, b);
      if (team.can('bookings')) import('./frameio-ui.js').then(M => { if (team === T0) (root.querySelector('.bk-group-delivery') || root.querySelector('.org-booking')).append(M.section(T0, b)); }, () => {});   // (its Frame.io links: B6)
      if (team.can('money')) import('./tbudget-ui.js').then(M => { if (team !== T0 || !root.isConnected) return; const el = M.bookingCard(T0, b); if (el) { const at = root.querySelector('#bk-budget'); if (at) at.after(el); else root.append(el); } }, () => {});   // (the shoot's budget: Team Budget, §15.17)
      if (apprOn()) { const T = team, slot = h('div', { class: 'org-appr-slot' }); root.querySelector('.org-booking').append(slot); apprMod().then(m => m.refresh(T).then(() => { if (team === T) slot.replaceChildren(m.line(T, b) || ''); })).catch(() => {}); }   // (waiting for approval: B4b)
    } else if (what === 'gear') {
      // (the Equipment page, after each draw: who has what, labels and scan, B3a: js/org/gear-ops.js)
      const [root] = a; if (root) import('./gear-ops.js').then(m => m.decorate(root), e => console.warn('org:', e));
    } else if (what === 'booking-save') { unitSave(a[0]); return planSave(...a); }   // (its shoot days lined up first: B5b)   // the booking editor's Save (B3, idea 14; B4b: availability first): → true while a sheet asks first
    else if (what === 'booking-form') return bookingForm(team, ...a);   // the booking editor's answer goes on top of the booking as it is by then (js/org/form-merge.js)
    else if (what === 'gear-log') { upkeep(m => m.logSheet(team, a[0])); return true; }   // the equipment's log (B3, idea 15: js/org/upkeep.js)
    else if (what === 'gear-card' || what === 'gear-page' || what === 'gear-line') {      // …its card, the page's notice, a booking's gear list
      const el = h(what === 'gear-line' ? 'span' : 'div', { class: 'org-upkeep-slot' }), T = team;
      upkeep(m => { if (team === T) (what === 'gear-card' ? m.cardBits(T, a[0], el) : what === 'gear-page' ? m.notice(T, el) : m.lineBits(T, a[0], a[1], el)); });
      return el;
    }
    else if (what === 'callsheet-days') return unitOn(null, a[0]);   // the call sheet's way into each shoot day's chat (B5b)
    else if (what === 'gear-money') return team.can('money');   // the Equipment page's values: only with Money (an owner's decision)
    else if (what === 'booking-fields') { unitLoad(); return projectFields(a[0]); }   // (B5b: the days' module, for Save)   // the booking editor's Project (B4a, idea 5)
    else if (what === 'send-defaults') return team.sendDefaults ? team.sendDefaults()[a[0]] || {} : {};   // what a send starts with in a team ('share': Share with crew)
    else if (what === 'booking-row') {
      const [el, b] = a, room = roomOf(b), u = room ? unread(room) : { n: 0 };
      if (room) u.n += unreadDays(room);   // (and its shoot days' chats: B5b)
      if (el && u.n) el.append(h('span', { class: 'chip-n org-row-n', role: 'img', 'aria-label': `${u.n} unread` }, String(u.n)));
    }
    else if (what === 'rate-lines' || what === 'hire-rate' || what === 'rate-doc') return rateHook(what, ...a);   // the team's rate cards (B4c, idea 7)
    else if (what === 'take-number') { const T = team; return import('./numbers.js').then(m => (team === T ? m.take(T, a[0], a[1]) : null)); }   // a document's number, as the team writes them (B4c)
    else if (what === 'doc-delete') return voidDoc(...a);   // a numbered invoice is made void, never deleted (B4c)
    else if (what === 'tb-cards') {   // Team Budget's cards for managers, into the section's place for them (track tb2: js/org/tb-cards.js)
      // (one set at a time: the section draws itself again on every change, and each draw lets the last set's listeners go)
      const [el] = a, T = team; tbCardsStop(); if (!el) return false;
      const mine = tbCardsN = tbCardsN + 1;
      import('./tb-cards.js').then(m => { if (team === T && el.isConnected && mine === tbCardsN) tbCardsOff = m.cards(el, T); }, e => console.warn('org:', e));
      return true;
    }
    else if (what === 'feed-watch') return feedOn(team);   // a calendar feed just turned on or renewed here: kept up to date from now (B4c)
  } catch (e) { console.warn('org:', e); }
}
// A booking's shoot days' chats (B5b, idea 12: js/org/unit-ui.js), for a booking that may have shoot days (more than one
// day, in a project, or a list kept): put in `at`, or handed back to be put (the call sheet's). Fetched when it is shown.
function unitOn(at, b) {
  if (!b || !(b.endDate > b.date || b.projectId || (Array.isArray(b.unitDays) && b.unitDays.length)) || !team.can('bookings')) return null;
  const el = h('div', { class: 'org-unit-slot' }), T0 = team;
  if (at) at.append(el);
  import('./unit-ui.js').then(m => { if (team === T0) el.replaceChildren(m.dayList(T0, b) || ''); }, () => {});
  return el;
}
// The unread messages of a booking's shoot days' rooms (the server lists only those this member may read).
const unreadDays = room => (team ? team.rooms().filter(r => r.room.startsWith(room + '.')).reduce((n, r) => n + (r.n || 0), 0) : 0);
// A booking's shoot days (B5b, idea 12: js/org/unit.js), fetched as the booking editor opens: its Save lines up the days'
// list (each day keeps its id, and so its chat room, as the dates move). Until the module has come a device that reads
// the booking lines the list up itself, the same way.
let unitMod = null;
const unitLoad = () => unitMod || import('./unit.js').then(m => { unitMod = m; return m; }, () => null);
const unitSave = v => { try { if (unitMod && v) unitMod.onSave(v, saved(v)); } catch (e) { console.warn('org:', e); } };
// The booking editor's Project select (B4a, idea 5: js/org/projects.js): it must answer at once, so it is drawn here
// from the team's projects as this device holds them; none while there are none, or this member may not write them.
function projectFields(b) {
  if (!store.db.projects || !store.db.projects.length) return [];
  const P = store.db.projects.filter(p => p && p.id && (p.status !== 'Archived' || p.id === (b && b.projectId)));
  return P.length && team.plansReady !== false && team.can('bookings') && team.can('edit') && (team.me.role === 'admin' || team.me.role === 'member') ? [{ key: 'projectId', label: 'In project', type: 'select', options: [['', 'No project'], ...P.map(p => [p.id, p.name])], missing: 'A project you cannot see', hint: 'Group this booking with others: a series, a campaign, a production over several days.' }] : [];
}
// Rate cards (B4c, idea 7: js/org/rates.js), fetched as the team opens when it has any: a booking's suggested quote and
// invoice lines priced from its card ('rate-lines' (b, lines, days) → the lines), and a person hired onto a booking with
// no rate typed offered their role's rate ('hire-rate' (b, values) → the values with the rate, or null). Only with Money;
// until the module has come, nothing is priced (the lines stay as Vdex suggests them, and stay editable either way).
// A team's invoice that has a number is never deleted (B4c, idea 7: js/org/numbers.js): Delete makes it void, and it keeps
// its number, so no number is ever missing without a reason. → true when that was done (js/money.js then stops).
function voidDoc(b, kind, cur) {
  if (kind !== 'invoice' || !b || !cur || !cur.number) return false;
  if (cur.status === 'Void') { toast(`Invoice ${cur.number} is void already. It stays, and keeps its number.`); return true; }   // (never deleted, void or not)
  if (!confirm(`Invoice ${cur.number} has a number, so it stays, marked void: its number is never used again. Make it void?`)) return true;
  store.update(d => { const x = d.bookings.find(y => y.id === b.id), doc = x && x.invoice; if (doc) { const t = Date.now(); x.invoice = { ...doc, status: 'Void', voidAt: t, updatedAt: t }; x.updatedAt = t; } });
  toast(`Invoice ${cur.number} is void. It keeps its number.`);
  return true;
}
// One watcher of this person's calendar feed while a team is open (js/org/feed.js watch()), started as it opens on a
// device that keeps a feed, or when the feed is turned on here (B4c).
let feedT = null;
function feedOn(t) {
  if (!t || feedT === t) return; feedT = t;
  import('./feed.js').then(m => { if (team === t && feedT === t) offs.push(m.watch(t), () => { if (feedT === t) feedT = null; }); else if (feedT === t) feedT = null; }, () => { if (feedT === t) feedT = null; });
}
let ratesMod = null;
const ratesLoad = () => (store.db.rateCards && store.db.rateCards.length && !ratesMod ? import('./rates.js').then(m => { ratesMod = m; }, () => {}) : Promise.resolve());
function rateHook(what, b, x, days) {
  if (what === 'rate-doc' && team.can('money') && b) { const card = ratesMod ? rateHook0(what, b, x, days) : (ratesLoad(), null); return card && card.taxRate !== undefined ? card : regionTax(b, card); }
  return rateHook0(what, b, x, days);
}
// A new quote or invoice with no tax from a rate card: the shoot's region's (else the team's) real VAT, GST or sales tax
// rate, from the built-in table (Team Budget, §15.17; js/org/tbudget.js docTax). Never the team's buffer. Still editable.
let tbMod = null;
const tbLoad = () => tbMod || import('./tbudget.js').then(m => { tbMod = m; return m; }, () => null);
function regionTax(b, card) {
  if (!tbMod || !tbMod.docTax) { tbLoad(); return card; }
  const t = tbMod.docTax(store.db, b); if (!t) return card;
  if (t.stale) toast(`The tax rate for ${t.region} is more than 12 months old: check it.`);
  return { ...(card || {}), ...t.values };
}
function rateHook0(what, b, x, days) {
  if (!ratesMod || !team.can('money') || !b) { ratesLoad(); return what === 'rate-lines' ? x : null; }
  if (what === 'rate-lines') return ratesMod.priceLines(store.db, b, x, days);
  if (what === 'rate-doc') {   // a new quote or invoice: the card's tax, and a word when its currency is not the documents' (after review)
    const t = ratesMod.docTerms(store.db, b, (store.db.profile || {}).currency || '$'); if (!t) return null;
    if (t.other) toast(`The “${t.card.name}” rate card is in ${t.card.currency}, and this ${x === 'quote' ? 'quote' : 'invoice'} is written in ${(store.db.profile || {}).currency || '$'}: its prices are not converted, so check them.`);
    return t.values;
  }
  if (!x || (x.rate !== '' && x.rate != null) || !x.role) return null;
  const r = ratesMod.hireRate(store.db, b, x.role); if (!r) return null;
  toast(`${x.role}: ${r.rate} a${r.rateUnit === 'hour' ? 'n hour' : ' day'}, from the team’s rate card. Change it any time.`);
  return { ...x, ...r };
}
// Double-booking warnings (B3, idea 14: js/org/clash.js), fetched as the team opens: on a booking's page, after its
// summary; and before the booking editor saves. Until the module has come, Save waits for it.
let clash = null;
const clashLoad = () => import('./clash.js').then(m => { clash = m; return m; });
let upkeepMod = null;
const upkeep = fn => (upkeepMod ? Promise.resolve(upkeepMod) : import('./upkeep.js').then(m => { upkeepMod = m; return m; })).then(fn, () => {});
function clashOn(root, b) {
  const put = m => { const el = m.box(b, store.db, id => { const bk = import('../pages/bookings.js'); bk.then(p => p.openBooking(id), () => {}); }); if (el) (root.querySelector('.hero') || root.lastChild).after(el); };
  if (clash) put(clash); else clashLoad().then(m => { if (root.isConnected) put(m); }, () => {});
}
const saved = v => (v.id ? store.byId('bookings', v.id) || null : null);   // the booking as it is saved now (not as the form was opened)
function clashSave(v, b, save, back) {
  if (!v || typeof save !== 'function') return false;
  if (clash) return clash.beforeSave(v, store.db, save, back, saved(v));
  clashLoad().then(m => { if (!m.beforeSave(v, store.db, save, back, saved(v))) save(); }, () => save());
  return true;
}
// Availability (B4b, idea 2: js/org/avail-ui.js): the booking editor's crew list says each person's days, and its Save
// warns first when someone unavailable is added (then the double-booking warnings). Loaded only while the team has days.
const hasDays = () => !!(team && store.db.availability && store.db.availability.length);
const availUi = () => import('./avail-ui.js');
// Approvals (B4b, idea 3: js/org/approvals.js): loaded while the team has a rule or a request; its state is worked out
// again after each change (a notice for each request that waits for this member), and Save asks first where a stage
// needs approval.
const mainOf = () => { const x = team && team._; if (!x) return null; const l = x.local.get('team:main'); if (l && l.body) return l.body; const k = x.ridKey.get('team:main'), r = k ? x.rows.get(k) : null; return r && r.ok ? r.body : null; };
const apprOn = () => !!(team && ((store.db.approvals && store.db.approvals.length) || ((mainOf() || {}).approve && ((mainOf().approve.what || []).length || (mainOf().approve.more || []).length))));
const apprMod = () => import('./approvals.js');
let apprSoon = 0;
function apprRefresh() { clearTimeout(apprSoon); if (!apprOn()) return; const T = team; apprSoon = setTimeout(() => apprMod().then(m => { if (team === T) return m.refresh(T); }).catch(e => console.warn('org:', e)), 300); }
// Team Budget (track tb2: js/org/tb-cards.js): on a device that holds Money, whether or not Team Budget is open, a shoot
// this device took over its budget asks for approval, and its managers are told when a budget reaches 80% or goes over:
// after each change and sync, a moment later (one run at a time, then once more if more came in meanwhile). Loaded only
// once the team has a shoot with budget lines or a department's budget.
let tbSoon = 0, tbBusy = false, tbAgain = false;
const tbOn = T => !!T && T.budgetReady && T.can('money') && (T.me.role === 'admin' || T.me.role === 'member')
  && ((store.db.bookings || []).some(b => b && b.budget && Array.isArray(b.budget.lines) && b.budget.lines.length) || Object.keys(((store.db.billing || {}).deptBudgets) || {}).length > 0);
function tbRefresh() {
  clearTimeout(tbSoon); const T = team; if (!tbOn(T)) return;
  tbSoon = setTimeout(() => {
    if (team !== T) return; if (tbBusy) { tbAgain = true; return; }
    tbBusy = true;
    import('./tb-cards.js').then(async m => { if (team !== T) return; await m.calcs(); await m.autoAsk(T); await m.alerts(T); }).catch(e => console.warn('org:', e))
      .finally(() => { tbBusy = false; if (tbAgain) { tbAgain = false; tbRefresh(); } });
  }, 1500);
}
function planSave(v, b, save, back) {
  if (!v || typeof save !== 'function') return false;
  if (!hasDays() && !apprOn()) return clashSave(v, b, save, back);
  const T = team, was = saved(v), go = () => { if (!clashSave(v, b, save, back)) save(); };
  const appr = () => (apprOn() ? apprMod().then(m => { if (team === T && m.beforeSave(T, v, was, go, back)) return; go(); }, () => go()) : go());
  if (!hasDays()) { appr(); return true; }
  availUi().then(m => { if (team === T && m.beforeSave(T, v, was, appr, back)) return; appr(); }, () => appr());
  return true;
}
function availForm(muts) {
  if (!shown() || !hasDays()) return;
  for (const m of muts) for (const n of m.addedNodes) {
    const f = n instanceof Element && n.classList.contains('sheet-back') ? n.querySelector('form.form') : null;
    if (f && f.querySelector('[data-key="date"]') && f.querySelector('input[type=checkbox][value]')) { const T = team; availUi().then(u => { if (team === T && f.isConnected) u.decorate(T, f); }, () => {}); }
  }
}
// window.vdexTeam (§5.6, §25.14): null until a team is open on this device. Beyond the design's members it has
// `roomOf(booking)` (the id of a booking's chat room, '' until the booking has been sent once) and `paused` (the
// server last said that teams are switched off for now).
const EVENTS = ['change', 'unread', 'billing', 'refused', 'conflict', 'notice'];
const V = {
  get id() { return team.tid; }, get name() { return name(); },
  get me() { const m = team.me; return { mid: m.mid, role: m.role, pages: m.pages }; },
  show, can: what => team.can(what),
  get team() { return team; },
  member: mid => team.member(mid), members: () => team.members(),
  billing: () => team.billing,
  // sell() → true only where Buy, prices and seats may be drawn: never in a store app (§12.9), and elsewhere only while
  // the billing this device was last shown (a pull, `hello`, a `bill` frame or GET billing: each made for this device)
  // says `sell: true` (an admin on the website, while it is on sale).
  sell: () => maySell() && !!(team.billing && team.billing.sell === true),
  enterprise: () => !!(team.billing && (team.billing.ent === true || Number(team.billing.entGrace) > Date.now())), // (B6: the team is on Enterprise, or in the 30 days' grace after it (A4), as the server last said)
  on(event, fn) { if (!EVENTS.includes(event)) throw new Error('no such event: ' + event); return team.on(event, fn); },
  unread,
  chatSlot: (el, opts) => slot('chat', el, m => m.slot(el, opts)),
  openChat: opts => part('chat').then(m => m.open(opts), () => toast('The chat ' + MISSING)),
  chatCard: el => slot('chat', el, m => m.card(el)),
  archiveCard: el => slot('archive', el, m => m.card(el)),
  everythingButton,
  offers: el => slot('archive', el, m => m.offers(el)),
  roomOf, get paused() { return paused; },
};

/* ------------------------------------------ the line under the top bar ------------------------------------------ */
// One line under the top bar, near the switch, while there is something to say (§12.7, §10.3): this device is signed
// out of its team, with Sign in again; or, while the team shows, why what is changed here cannot go to it (the Team
// page's team.line(): read-only, or more members than seats). js/org/billing.js words it; it is fetched when a team opens.
let B = null, lineEl = null;
const billing = () => (B ? Promise.resolve(B) : import('./billing.js').then(m => (B = m)));
const closedLine = () => { try { return team && B ? B.closedLine(team) : ''; } catch (e) { console.warn('org:', e); return ''; } };
function drawLine() {
  const top = document.querySelector('header.top');
  if (!team || !top) { if (lineEl) lineEl.remove(); lineEl = null; return; }
  // (signed out, the line shows in both spaces; in the person's own Vdex nothing of theirs waits for the team)
  const out = signedOut(), text = out ? stopped() ? STOPPED(name()) + (shown() ? '' : ' Your own Vdex is not affected.') : `This device is signed out of ${name()}, so nothing goes to the team or comes from it. ${shown() ? 'What you change here waits on this device until you sign in again.' : 'Your own Vdex is not affected.'}` : shown() ? closedLine() : '';
  if (!lineEl || !lineEl.isConnected) { lineEl = h('div', { id: 'orgLine', class: 'org-line', role: 'status', hidden: true }); top.after(lineEl); }
  const key = (out ? 'out|' : '') + text, el = lineEl, held = out && stopped();
  if (el.dataset.said === key) return;
  el.dataset.said = key;
  // (not under a press: Sign in again may be the control being pressed)
  unpressed(() => { el.hidden = !text; el.replaceChildren(...(text ? [h('span', { class: 'org-line-text' }, text), out ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => (held ? stoppedSheet() : signInAgain()) }, held ? 'What now?' : 'Sign in again') : null] : []).filter(Boolean)); });
}
// The forms of a team that takes no changes say so at their top, in the same words: what is saved in them waits here.
// (A sheet of the organisation's own screens, and the chat, which says it where the message is typed, are left alone.)
function formLine(muts) {
  const text = shown() ? closedLine() : ''; if (!text) return;
  for (const m of muts) for (const n of m.addedNodes) {
    if (!(n instanceof Element) || !n.classList.contains('sheet-back')) continue;
    const s = n.querySelector('.sheet'), body = n.querySelector('.sheet-body');
    if (!s || !body || s.classList.contains('org-sheet') || body.querySelector('.org-flow, .org-chat, .org-composer, .org-closed-line') || !body.querySelector(TYPED)) continue;
    body.prepend(h('p', { class: 'org-closed-line', role: 'status' }, text));
  }
}
// The last week before a team is deleted for want of payment: its sheet, once a visit, when the team's space opens.
function lastWeek() { const t = team; billing().then(async b => { await clear(); if (team === t && shown()) b.lastWeekSheet(t); }).catch(() => {}); }

/* --------------------------------------------------- signed out --------------------------------------------------- */
// The server no longer takes this device's sign-in (it ran out while Vdex was not opened for weeks, or it was ended on
// the server): nothing goes to the team or comes from it until the person signs in again with their address (§10.3).
// What waits to be sent stays in the queue, and goes once they have. They are asked by a sheet once a visit, never
// again by itself, so a refusal can never come round as a loop; after that the line above, the switch and Account
// say it, each with Sign in again.
let unsigned = false, askedOut = false, asking = false, outAs = '';   // outAs: the reason last said (api.js signedOutWhy())
export const signedOut = () => unsigned && !!team && !goneWhy();
function setOut(on) {
  const as = on ? api.signedOutWhy() : '';
  if (unsigned === on && as === outAs) return;
  unsigned = on; outAs = as; paint(); dispatchEvent(new Event('org-change'));
  if (on && !askedOut) { askedOut = true; askOut(); }
}
// Looked at once the event has settled: a sign-in ended because the member was removed is said by the out-of-team note.
const lookOut = t => setTimeout(() => api.session().then(s => { if (team === t && !goneWhy()) setOut(!s); }, () => {}), 300);
async function askOut() {
  asking = true; await clear(); await wait(500); await clear();
  if (!signedOut() || !asking) return;   // (they have opened it themselves meanwhile)
  await css('shell');
  if (stopped()) { stoppedSheet(); return; }
  const n = name(), waits = team.pending().n, s = sheet('Sign in again', h('div', { class: 'stack' },
    h('p', null, byCompany() ? BY_COMPANY(n) : api.signedOutWhy() === 'session' ? `${n} asks everyone to sign in again from time to time, and it is time. Until you sign in again, nothing goes to the team or comes from it.` : `This device is signed out of ${n}: its sign-in ran out, or was ended on Vdex’s server. Until you sign in again, nothing goes to the team or comes from it.`),
    // (in the person's own Vdex nothing of theirs waits for the team: only what was made in the team, if anything)
    h('p', null, shown() ? (waits ? `${plural(waits, 'change')} made here ${waits === 1 ? 'waits' : 'wait'} on this device until you sign in again.` : 'Anything you change here waits on this device until you sign in again.')
      : 'Your own Vdex is not affected.' + (waits ? ` ${plural(waits, 'change')} made in ${n} ${waits === 1 ? 'waits' : 'wait'} on this device until you sign in again.` : '')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { s.close(); signInAgain(); } }, 'Sign in again'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Not now')),
    byCompany() ? null : noCode(), h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { s.close(); removeAsk(); } }, `Remove ${n} from this device`))));
}
// The person's company has stopped their access: its staff list no longer has them (B6, C). No code was missed and no sign-in
// ran out, so none of that is said. What is on this device stays readable and what was not sent is kept: an admin may let
// them back in, and Sign in again is the way in once one has. It asks once by itself, then from the line's What now?.
const stopped = () => api.signedOutWhy() === 'held';
const STAYS = n => `While it is stopped you cannot leave ${n}, or delete your sign-in, yourself: ask your admin to remove you.`;
export async function stoppedSheet() {
  await css('shell');
  if (!signedOut() || !stopped()) return;
  const n = name(), k = team.pending().n, s = sheet('Your access has been stopped', h('div', { class: 'stack' },
    h('p', null, `Your company’s staff list says you no longer have Vdex, so ${n} is closed to this device. Nothing was deleted. You can still read what is here, but nothing goes to the team or comes from it.`),
    k ? h('p', null, `${plural(k, 'change')} made here ${k === 1 ? 'has' : 'have'} not been sent. ${k === 1 ? 'It stays' : 'They stay'} on this device and ${k === 1 ? 'goes' : 'go'} up if you are let back in.`) : null,
    h('p', null, 'If this is a mistake, ask your admin. Only they can let you back in. When they have, sign in again here.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { s.close(); signInAgain(); } }, 'Sign in again'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Not now')),
    h('p', { class: 'muted small' }, STAYS(n) + ' Your own Vdex on this device is not affected.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { s.close(); removeAsk(); } }, `Remove ${n} from this device`))));
}
// The team takes the company's sign-in only, and this device had signed in with an emailed code (B6).
const byCompany = () => api.signedOutWhy() === 'sso';
const BY_COMPANY = n => `${n} now uses your company’s sign-in. Until you sign in with your company, nothing goes to the team or comes from it. What you changed is kept.`;
// A member who was removed, who left from another device, or whose team was deleted while this device was away is
// signed out too, and the device cannot tell (it hears no more from the team): signing in again cannot bring it back,
// and no code comes unless the address was invited again, so the way out that needs none is offered beside Sign in again.
export const noCodeText = n => `If you are no longer in ${n}, or it was deleted, signing in again cannot work, and a code may not come: you can remove its copy from this device. Your own Vdex is not touched.`;
const noCode = () => h('p', { class: 'muted small' }, noCodeText(name()));
// signInAgain({ again }): the screens of js/org/first-use.js; signedIn() when they are done. again: 'fresh': as it has it.
export function signInAgain(o) { if (!team) return; asking = false; const t = team; import('./first-use.js').then(m => m.signInAgain(t, o), () => toast('Signing in ' + MISSING)); }
// signedIn(t): this device is signed in again: what waited is sent, the team is pulled, the live connection made again.
export function signedIn(t) {
  if (!t || team !== t) return;
  unsigned = false; outAs = ''; paint(); dispatchEvent(new Event('org-change'));
  const x = t._;
  if (x && x.leader && !x.locked && !x.gone && !x.shut) { live.close(); live.connect(t); outbox.drain(t).catch(e => console.warn('org:', e)); }
  else if (x && x.tell) x.tell({ t: 'out' });   // (the tab that leads sends what waits)
}

/* ------------------------------------------- opening and letting go ------------------------------------------- */
// What a person is told when this device is out of its team. Nothing is deleted: the copy stays until their own tap.
const OUT = {
  removed: n => [`You are no longer in ${n}`, `Your admin removed you from ${n}, or removed this device. Nothing was deleted here: the team’s copy stays on this device, as it was, until you remove it.`],
  ended: n => [`${n} has been deleted`, `Its admin deleted ${n}. Nothing was deleted here: the team’s copy stays on this device, as it was, until you remove it.`],
  alert: n => [`${n} is paused on this device`, `This team’s history on the server does not match what this device saw. Vdex has stopped syncing with it and has deleted nothing. Tell your admin: they can compare safety codes and the history’s number with you (Team → Devices). After that you can join again, which takes the team’s history afresh.`],
};
// removeAsk(): "Remove <team> from this device", asked once more because nothing brings the copy back. What still waits
// to be sent goes with the copy (signed out, or out of the team), so it is named first, to be copied (§8, §11.7).
export function removeAsk() {
  if (!team) return;
  const n = name(), waiting = unsent(), k = waiting.length, ask = sheet(`Remove ${n} from this device?`, h('div', { class: 'stack' },
    k ? h('div', { class: 'org-waiting' }, h('p', null, `${plural(k, 'change')} made on this device ${k === 1 ? 'has' : 'have'} not been sent, so the team does not have ${k === 1 ? 'it' : 'them'}, and removing the copy deletes ${k === 1 ? 'it' : 'them'}. Copy what you need first:`), waitList(waiting)) : null,
    h('p', null, 'The team’s bookings and chats leave this device. Your own Vdex is not touched.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', type: 'button', onclick: async () => { ask.close(); await space.remove(); toast(`${n} was removed from this device.`); dispatchEvent(new Event('org-change')); } }, 'Remove it'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => ask.close() }, 'Keep it'))));
}
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);   // (outbox.list() names one "a booking": it starts a line here)
// What was made on this device and never sent (a message too: it is read in its chat). None under the history alert,
// whose Check again may yet send it.
const unsent = () => { if (!team || goneWhy() === 'alert') return []; try { return outbox.list(team).filter(i => i.kind === 'rec' || i.kind === 'msg'); } catch (e) { console.warn('org:', e); return []; } };
const waitList = items => h('ul', null, items.map(i => h('li', null, h('strong', null, capital(String(i.what))), i.kind === 'msg' ? ' (open its chat to copy it)' : null, i.text ? h('pre', { class: 'org-waiting-text', tabindex: 0 }, i.text) : null)));
// outNote() → what Account and the sheet below show while this device is out of its team; null while it is in.
export function outNote() {
  const held = signedOut() && stopped();
  if (signedOut()) return h('div', { class: 'org-out stack' }, h('p', { class: 'org-out-title' }, h('strong', null, held ? 'Your access has been stopped.' : `This device is signed out of ${name()}.`)),
    h('p', null, held ? STOPPED(name()) + (shown() ? ' What you change here waits on this device.' : ' Your own Vdex is not affected.') : byCompany() ? BY_COMPANY(name()) : 'Until you sign in again, nothing goes to the team or comes from it. ' + (shown() ? 'What you change here waits on this device.' : 'Your own Vdex is not affected.')),
    held ? h('p', { class: 'muted small' }, `Once your admin has let you back in, sign in again. ${STAYS(name())}`) : byCompany() ? null : noCode(),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => signInAgain() }, 'Sign in again'), h('button', { class: 'btn ghost', type: 'button', onclick: removeAsk }, `Remove ${name()} from this device`)));
  const why = goneWhy(); if (!why || !team) return null;
  const t = team, [title, text] = OUT[why](name()), waiting = unsent();
  // The alert is not for ever: "Check again" has the device fetch the team's whole history afresh and verify it.
  const said = h('p', { class: 'org-out-said', role: 'status' });
  const again = why === 'alert' && typeof t.recheck === 'function' && h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    again.disabled = true; said.textContent = 'Checking the team’s history…';
    let ok = null; checking = true; try { ok = await t.recheck(); } catch { ok = null; } finally { checking = false; }
    again.disabled = false; if (ok === true) outSheet = null;   // (this sheet says it itself, and stays until it is closed)
    said.textContent = ok === true ? `The history checks out now. ${name()} is syncing again on this device.` : ok === false ? 'It still does not match. Nothing was deleted. Tell your admin.' : 'Vdex could not check just now. Check the connection and try again.';
    if (ok === true) { again.closest('.actions').remove(); follow(); }
  } }, 'Check again');
  return h('div', { class: 'org-out stack' }, h('p', { class: 'org-out-title' }, h('strong', null, title + '.')), h('p', null, text), said,
    waiting.length ? h('div', { class: 'org-waiting' }, h('p', null, 'These changes had not been sent, so the team does not have them. Copy what you need:'), waitList(waiting)) : null,
    h('div', { class: 'actions' }, again, h('button', { class: 'btn danger', type: 'button', onclick: removeAsk }, `Remove ${name()} from this device`)));
}
// The alert cleared by a "Check again" of another tab (or of Account's note): the engine says so only with a change of
// the log, and this tab's sheet goes with a line that says it.
function cleared(e) {
  if (!e || !e.log || checking || goneWhy() || !outSheet || !outSheet.el.isConnected) return;
  outSheet.close(); outSheet = null; toast(`The history checks out now. ${name()} is syncing again on this device.`);
}
async function sayOut() {
  await clear();
  const why = goneWhy(); if (!why || !team) return;
  await css('shell');
  outSheet = sheet(OUT[why](name())[0], outNote());
}

function letGo() {
  closePopup(false);
  for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
  tbCardsStop();
  if (sw) sw.remove(); sw = null;
  for (const [row] of rows) row.remove(); rows = [];
  team = null; window.vdexTeam = null; window.logiHook = null; outSheet = null; unsigned = false; askedOut = false; outAs = '';
  follow(); drawLine();
  dispatchEvent(new Event('org-change'));          // Settings → Account draws itself again
}
// open(t): a Team has opened on this device (at a start from its cache, after a start, a join or a recovery).
// `front`: show it now (a team just started or joined); otherwise the space the store shows stays.
export async function open(t, { front = false } = {}) {
  if (!t) return null;
  if (team !== t) {
    if (team) letGo();
    team = t; window.vdexTeam = V; window.logiHook = hook;
    css('shell');
    drawSwitch(); wrapGo();
    let soon = 0;                                // (a change is said before it is in the queue: what waits is counted a moment later)
    const redraw = e => { const same = unseen(t, e); if (shown() && e && ((e.rids && e.rids.length) || e.log) && !same) store.touch(); cleared(e); follow(); clearTimeout(soon); soon = setTimeout(paint, 400); };   // the store has no redraw for a team's change: this is it
    offs.push(t.on('change', redraw), t.on('unread', () => paint()), t.on('sync', () => follow()),          // (a page's key can come with a sync that brings nothing else: the drum follows)
      t.on('billing', () => paint()), t.on('notice', () => paint()),
      t.on('gone', ({ why }) => { if (why === 'left') letGo(); else { follow(); sayOut(); } }), t.on('alert', () => { follow(); sayOut(); }));
    // The server's switch, asked at most once an hour while in a team, so a team's device hears `closed` quickly (§4.4).
    const ask = () => api.status({ fresh: true }).then(s => { paused = !(s && (s.mode === 'on' || s.mode === 'beta')); }, () => {});
    const timer = setInterval(ask, TIMES.statusTeamMs); offs.push(() => { clearInterval(timer); clearTimeout(soon); });
    fetchParts(t); clashLoad().catch(() => {});
    ratesLoad(); offs.push(t.on('change', () => { if (!ratesMod) ratesLoad(); }));   // (the team's rate cards, once it has any: B4c)
    const tbWant = () => { const tf = store.db.billing && store.db.billing.tfin; if (!tbMod && t.can('money') && tf && tf.region) tbLoad(); }; tbWant(); offs.push(t.on('change', tbWant));   // (a quote's tax from the team's region, once it has one: Team Budget)
    offs.push(t.on('sync', () => { try { if (localStorage.getItem('vdex-org-numlater:' + t.tid)) import('./numbers.js').then(m => { if (team === t && shown()) m.catchUp(t); }, () => {}); } catch { /* no storage */ } }));   // (drafts saved offline take their numbers: B4c)
    try { if (localStorage.getItem('vdex-org-feed:' + t.tid)) feedOn(t); } catch { /* no storage */ }   // (this person's calendar feed, kept up to date while the team is open: B4c)
    t._.clinkKeep = () => { if (t._.clinkOn) return; t._.clinkOn = 1; import('./clinks.js').then(m => { if (team === t) offs.push(m.watch(t, () => store.db)); }, () => { t._.clinkOn = 0; }); };   // (client links this member keeps up to date: B5a; clinks.js calls it when a link is kept up to date)
    try { if (localStorage.getItem('vdex-org-clinks:' + t.tid) === '1') t._.clinkKeep(); } catch { /* no storage */ }
    billing().then(() => { if (team === t) paint(); }, () => {});
    offs.push(api.on('signed-out', () => lookOut(t)));
    offs.push(live.on('domainNotice', f => { if (team === t && t.can('admin')) import('./domains.js').then(m => { if (m.notice) m.notice(f); }).catch(e => console.warn('org:', e)); }));   // (to admins, wherever they are in Vdex: a domain, or the company sign-in, needs looking at; B6)
    import('./session-ui.js').then(m => { if (team === t) offs.push(m.watch(t, signInAgain)); }, () => {});   // (a day before the team's session length runs out, said once: B6 A3)
    // Signed in again in another tab of this browser: this tab hears it from the team (the tab that leads is told to
    // send what waits, the others that something came in) and takes it up: its line goes, and if it leads it connects
    // again and sends what waited. Only a sign-in to this team as this member counts.
    const heard = () => { if (unsigned && team === t) api.session().then(s => { if (s && unsigned && team === t && s.tid === t.tid && s.mid === t.me.mid) signedIn(t); }, () => {}); };
    offs.push(t.on('change', heard), t.on('sync', heard));
    const forms = new MutationObserver(formLine); forms.observe(document.body, { childList: true }); offs.push(() => forms.disconnect());
    const avail = new MutationObserver(availForm); avail.observe(document.body, { childList: true }); offs.push(() => avail.disconnect());   // (B4b)
    offs.push(t.on('change', apprRefresh), t.on('sync', apprRefresh)); apprRefresh();   // (approvals: B4b)
    offs.push(t.on('change', tbRefresh), t.on('sync', tbRefresh), () => clearTimeout(tbSoon)); tbRefresh();   // (Team Budget's requests and alerts: track tb2)
    // A guest's access near its end (B2: js/org/guest-ends.js): the admin who is asked about it is shown a sheet as the
    // team opens, once its first pull is in, while nothing else is open over the app.
    const ends = () => {
      if (team !== t || goneWhy() || !t.can('admin') || !guestsEnding(t.state, Date.now()).length) return;
      const app = document.getElementById('app'); if (!app || app.inert || tourActive() || document.querySelector('.sheet')) return;
      import('./guest-ends.js').then(g => { if (team === t) g.remind(t); }, () => {});
    };
    let endsOff = t.on('sync', () => { if (endsOff) { endsOff(); endsOff = null; } ends(); if (team === t && t.can('admin')) upkeep(m => m.nudge(t)); }); offs.push(() => { if (endsOff) endsOff(); });   // (and equipment due for service: B3, idea 15)
    offs.push(t.on('sync', lockLook), t.on('change', lockLook), lock.onChange(() => { follow(); lockLook(); }), () => clearTimeout(lockTimer)); lockLook();   // (the device lock rule: B5d)
    offs.push(t.on('sync', favLook), t.on('change', favLook)); favLook(); unseen(t);
    lookOut(t);
    if (goneWhy()) sayOut();
    dispatchEvent(new Event('org-change'));
  }
  if (front && !shown()) { switching = true; try { space.show(true); } finally { switching = false; } }
  follow();
  return t;
}
// offer(fresh): this person was let in while they were in their own Vdex, and the team is behind the switch. They are
// asked, once nothing is open over the app and they are not typing, so that what is meant for the team is not added to
// their own by mistake. Asked again at the next start if Vdex was closed before they answered (OFFER keeps the team).
const OFFER = 'logi-team-offer';
const busyTyping = () => { const el = document.activeElement; return !!el && el.matches('input, textarea, select, [contenteditable]'); };
export async function offer(fresh = false) {
  const t = team; if (!t) return;
  if (fresh) ls.set(OFFER, t.tid);
  if (ls.get(OFFER) !== t.tid) return;
  const app = document.getElementById('app');
  if (fresh && app && (app.inert || busyTyping())) toast(`You are in ${name()} now. Use the switch at the top to open it.`);
  await css('shell');
  for (let i = 0; i < 20 && team === t && !t.name; i++) await wait(250);   // (its name comes with the first pull)
  do { await clear(); if (busyTyping()) await wait(500); } while (team === t && (busyTyping() || document.getElementById('app').inert));
  const over = () => { try { localStorage.removeItem(OFFER); } catch { /* blocked storage */ } };
  if (team !== t || goneWhy() || ls.get(OFFER) !== t.tid) return;
  if (shown()) { over(); return; }
  const n = t.name || 'your team', s = sheet(`You are in ${n} now`, h('div', { class: 'stack' },
    h('p', null, `You are looking at your own Vdex. What you add here is only yours: ${n} does not get it.`),
    h('p', null, `To see the team’s work and add to it, open ${n}. The switch at the top changes between the two at any time.`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { s.close(); show('team'); } }, `Open ${n}`),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Stay in my own Vdex'))), { onClose: over });
}
// bring(t) → true when shown: a team that opened behind no screen of its own (a start finished at the next start) is
// shown the way the switch shows it (§5.6's order), but only while nothing is open over the app and no walkthrough
// runs. Otherwise it waits behind the switch: what the person is typing in their own Vdex stays theirs.
export async function bring(t) {
  await open(t);
  const app = document.getElementById('app');
  if (!app || app.inert || tourActive()) return false;
  return show('team');
}
// The screens of a company sign-in that came back are closed: a sign-in that ends later in this visit is asked for as any.
// ask: they were not about signing in again, so one that has ended already is asked for now.
export function returned({ ask = false } = {}) { askedOut = false; if (ask && unsigned) { askedOut = true; askOut(); } }
// A company sign-in this device started and never finished (js/org/company.js): taken up, or said once, at the next start.
async function halfWay(t) {
  if (!(await (await openCache()).get('meta', 'ssoGoing'))) return;
  askedOut = true; await clear();
  if (team !== t) return;
  const up = await (await import('./company.js')).unfinished(t); if (up) { up.closed.then(() => returned()); return; }
  returned({ ask: true });
}
// resume(): at a start on a device that is in a team. From the cache alone, never the network. A copy that cannot
// be opened is said in words once the app is drawn, and Vdex starts as the person's own. `at`: what a link brought: with a
// company sign-in coming back (`sso.…`), or one that was left half-way, its screens take the place of "Sign in again".
export async function resume(at = '') {
  try {
    const r = await space.resume(), app = document.getElementById('app');
    // The team took longer to open than js/app.js waits, and the person is in a sheet of their own Vdex meanwhile: the
    // team is not put on show under it (what they save there would go into the team). It waits behind the switch.
    const under = !!r && !!drumOf.current() && !!app && app.inert && store.spaceShown() === r.id;
    if (under) space.show(false);
    askedOut = /^sso\./.test(at);
    const t = await open(r);
    if (t && !at) halfWay(t).catch(e => console.warn('org:', e));
    if (under) toast(`${name()} is open. Use the switch at the top to show it.`); else if (t && !at) offer().catch(e => console.warn('org:', e));
    // An admin who came back in by the recovery key and closed Vdex before the new key was set: the team takes nothing until it is.
    if (t && !goneWhy() && t.me.role === 'admin' && t.state.recovery && t.state.recovery.used && t.state.recovery.did === t.me.did) clear().then(() => import('./first-use.js')).then(m => m.newKey(t)).catch(() => {});
    return t;
  } catch (e) {
    if (!(e instanceof CacheError)) { console.error('org:', e); return null; }
    if (e.code === 'tab') clear().then(() => sheet('Your team is open in another tab', h('p', null, 'Your team is open in another tab of this browser. This tab shows your own Vdex.')));
    else if (e.code === 'gone') clear().then(() => {
      const s = sheet('Your team’s copy is gone', h('div', { class: 'stack' },
        h('p', null, 'This device’s copy of your team is gone. Join again to get it back.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', type: 'button', onclick: async () => { s.close(); await space.remove(); (await import('./first-use.js')).open('join'); } }, 'Join again'),
          h('button', { class: 'btn ghost', type: 'button', onclick: async () => { s.close(); await space.remove(); } }, 'Use my own Vdex'))));
    });
    return null;
  }
}
