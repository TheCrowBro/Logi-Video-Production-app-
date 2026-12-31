// Vdex for Organisations: the team's Equipment page, with who has what (B3a, ideas 1 and 16; docs/organisations-design.md
// §15.9). js/pages/gear.js draws the page as it always has and, in a team only, fetches this module and hands it the page
// after each draw: it adds, on each item's card, who has it and since when, when it is due back (overdue said so), and
// Check out… / Check in; on each kit's card, Check out the kit…; and above the list, Who has what (overdue first),
// Check out a booking's gear…, Labels… and Scan. Everyone who holds Equipment sees who has what; who may write the team's
// gear (its admins and members with Equipment) checks out and in; a guest only looks. Values are never shown here.
import { h, sheet, toast, fmtShort, todayISO } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { css } from './where.js';
import * as C from './checkout.js';
import { current } from './space.js';

const teamOf = () => (window.vdexTeam && window.vdexTeam.team) || current() || null;
// (a guest's device is not given the team's people, B2: it says "a team member")
const nameOf = (T, mid) => { const m = mid && T.member(mid); return (m && (m.name || m.email)) || (T.me.role === 'guest' || T.me.role === 'freelancer' ? 'a team member' : 'someone no longer in the team'); };
const dayOf = at => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const ymd = at => { const d = new Date(at); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// An item's condition (B3b, js/org/upkeep.js), read defensively: "In repair: why" or "Retired: why", or '' while in use.
// Checking out such an item is asked first, never forbidden.
export const conditionWords = g => { const c = g && (g.condition === 'repair' || g.condition === 'retired') ? g.condition : ''; return c ? (c === 'repair' ? 'In repair' : 'Retired') + (g.conditionNote ? ': ' + String(g.conditionNote).split('\n')[0].slice(0, 120) : '') : ''; };
// "With Bea since 3 Dec · due back Fri 12 Dec", the words the card, the lists and the scan say.
export function outWords(T, g) {
  const s = C.stateOf(g); if (!s) return '';
  const bk = s.bk ? store.byId('bookings', s.bk) : null;
  return [`With ${nameOf(T, s.to)} since ${dayOf(s.at)}`, bk && `for ${bk.title}`, s.due && (C.overdue(g) ? `overdue: was due back ${fmtShort(s.due)}` : `due back ${fmtShort(s.due)}`)].filter(Boolean).join(' · ');
}

// Called by the Equipment page after each draw, in a team. Idempotent: what is drawn already is not drawn twice.
export function decorate(root) {
  const T = teamOf(); if (!T || !T.can('gear') || !root.isConnected) return;
  css('gear-ops');
  const may = C.mayWrite(T), gear = store.db.gear;
  const head = root.querySelector('.page-head');
  if (head && !root.querySelector('.org-gear-ops')) {
    const out = C.outList(gear), late = out.filter(x => x.late);
    head.after(h('div', { class: 'org-gear-ops' },
      late.length > 0 && h('p', { class: 'warn small org-gear-late' }, icon('warn'), ` ${late.length} overdue: ` + late.slice(0, 4).map(x => `${x.g.name} (${nameOf(T, x.s.to)})`).join(', ') + (late.length > 4 ? '…' : '')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small', type: 'button', 'data-gear-who': '', onclick: () => whoSheet(T) }, `Who has what (${out.length} out)`),
        gear.length > 0 && h('button', { class: 'btn ghost small', type: 'button', 'data-gear-scan': '', onclick: () => import('./scan.js').then(m => m.scanSheet(T)).catch(e => toast('Scan could not be opened: ' + (e.message || e))) }, icon('scan'), ' Scan'),
        may && h('button', { class: 'btn ghost small', type: 'button', 'data-gear-booking': '', onclick: () => bookingSheet(T) }, 'Check out a booking’s gear…'),
        may && gear.length > 0 && h('button', { class: 'btn ghost small', type: 'button', 'data-gear-labels': '', onclick: () => import('./labels.js').then(m => m.labelSheet(T)).catch(e => toast('Labels could not be opened: ' + (e.message || e))) }, 'Labels…'))));
  }
  for (const card of root.querySelectorAll('.gear-card[data-id]')) {
    if (card.querySelector('.org-gout')) continue;
    const g = store.byId('gear', card.dataset.id); if (!g) continue;
    const s = C.stateOf(g);
    card.append(h('div', { class: 'org-gout' + (C.overdue(g) ? ' late' : '') },
      h('span', { class: 'small' + (s ? '' : ' muted') }, s ? outWords(T, g) : 'In'),
      may && (s ? h('button', { class: 'btn ghost small', type: 'button', 'data-gear-in': g.id, onclick: () => checkInNow(T, [g.id]) }, 'Check in')
        : h('button', { class: 'btn ghost small', type: 'button', 'data-gear-out': g.id, onclick: () => outSheet(T, [g.id], g.name) }, 'Check out…')),
      (g.outLog || []).length > 0 && h('button', { class: 'btn ghost small', type: 'button', 'data-gear-history': g.id, onclick: () => historySheet(T, g.id) }, 'History')));
  }
  if (may) for (const card of root.querySelectorAll('.kit-card[data-id]')) {
    if (card.querySelector('.org-gout')) continue;
    const k = store.byId('kits', card.dataset.id); if (!k) continue;
    const ids = (k.gear || []).filter(id => store.byId('gear', id)); if (!ids.length) continue;
    card.append(h('div', { class: 'org-gout' }, h('button', { class: 'btn ghost small', type: 'button', 'data-kit-out': k.id, onclick: () => outSheet(T, ids, k.name) }, 'Check out the kit…')));
  }
}

export async function checkInNow(T, ids) {
  if (!T.gate()) return [];
  const done = await C.checkIn(T, ids);
  if (done.length) toast(done.length === 1 ? `${store.byId('gear', done[0]).name} is checked in.` : `${done.length} items are checked in.`);
  return done;
}

// Check out…: to whom, until when, and for which booking (a freelancer is offered only with a booking they are on).
export function outSheet(T, ids, title, { bk = '', onDone } = {}) {
  if (!C.mayWrite(T)) { toast('Only the team’s admins and members with Equipment can check gear out.'); return null; }
  const books = C.bookingsFor(ids, store.db.bookings || []);
  const bkBox = h('select', { id: 'org-out-bk' }, h('option', { value: '' }, 'No booking'), books.map(b => h('option', { value: b.id, selected: b.id === bk }, `${b.title} (${fmtShort(b.date)})`)));
  const who = h('select', { id: 'org-out-to' });
  const fill = () => {
    const b = books.find(x => x.id === bkBox.value), list = C.holders(T, { bookings: b ? [b] : [] }), had = who.value;
    who.replaceChildren(...list.map(p => h('option', { value: p.mid, selected: p.mid === had || (!had && p.mid === T.me.mid) }, p.name + (p.mid === T.me.mid ? ' (you)' : p.role === 'freelancer' ? ' (freelancer on this booking)' : ''))));
    if (b && !due.value) due.value = String(b.endDate || b.date || '');
  };
  const due = h('input', { id: 'org-out-due', type: 'date', min: todayISO() });
  bkBox.onchange = fill;
  const bad = ids.map(id => store.byId('gear', id)).filter(g => conditionWords(g));   // in repair or retired: asked first
  const anyway = bad.length ? h('input', { id: 'org-out-anyway', type: 'checkbox', onchange: () => { go.disabled = !anyway.checked; } }) : null;
  const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!who.value) { toast('Choose who takes it.'); return; }
    if (anyway && !anyway.checked) { anyway.focus(); return; }
    if (!T.gate()) return;
    go.disabled = true;
    const done = await C.checkOut(T, ids, { to: who.value, due: due.value || '', bk: bkBox.value || '' }).finally(() => { go.disabled = false; });
    toast(done.length ? `${done.length === 1 ? store.byId('gear', done[0]).name + ' is' : done.length + ' items are'} checked out to ${nameOf(T, who.value)}.` : 'Nothing changed.');
    s.close(); if (onDone) onDone(done);
  } }, ids.length > 1 ? `Check out ${ids.length} items` : 'Check out');
  const s = sheet('Check out: ' + title, h('div', { class: 'stack org-gear-sheet' },
    ids.length > 1 && h('p', { class: 'muted small' }, ids.map(id => (store.byId('gear', id) || {}).name).filter(Boolean).join(', ')),
    anyway && h('div', { class: 'warn small org-out-cond', role: 'note' }, h('p', null, bad.map((g, i) => [i ? ' · ' : '', icon('warn'), ` ${g.name}: ${conditionWords(g)}`])),
      h('label', { class: 'check' }, anyway, ' Check out all the same')),
    books.length > 0 && h('div', { class: 'field wide' }, h('label', { for: 'org-out-bk' }, 'For a booking'), bkBox),
    h('div', { class: 'field wide' }, h('label', { for: 'org-out-to' }, 'Who takes it'), who),
    h('div', { class: 'field wide' }, h('label', { for: 'org-out-due' }, 'Due back (optional)'), due),
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Cancel'))), { dismissOnBackdrop: false });
  fill(); if (anyway) go.disabled = true;
  return s;
}

// Check out a booking's gear…: an upcoming booking with gear, all of it at once.
export function bookingSheet(T) {
  const day = todayISO(), list = (store.db.bookings || []).filter(b => b.status !== 'Cancelled' && String(b.endDate || b.date || '') >= day && (b.gear || []).some(id => store.byId('gear', id))).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!list.length) { toast('No booking from today on has gear on it.'); return null; }
  const s = sheet('Check out a booking’s gear', h('div', { class: 'stack org-gear-sheet' },
    h('ul', { class: 'org-gear-list' }, list.map(b => { const ids = b.gear.filter(id => store.byId('gear', id)); return h('li', null, h('span', null, h('strong', null, b.title), ' ', h('span', { class: 'muted small' }, `${fmtShort(b.date)} · ${ids.length} item${ids.length === 1 ? '' : 's'}`)),
      h('button', { class: 'btn ghost small', type: 'button', 'data-bk-out': b.id, onclick: () => { s.close(); outSheet(T, ids, b.title, { bk: b.id }); } }, 'Check out…')); }))));
  return s;
}

// Who has what: everything out, overdue first, by holder; Check in beside each for who may.
export function whoSheet(T) {
  const body = h('div', { class: 'stack org-gear-sheet' });
  const draw = () => {
    const out = C.outList(store.db.gear), may = C.mayWrite(T);
    body.replaceChildren(out.length ? h('ul', { class: 'org-gear-list' }, out.map(({ g, late }) => h('li', { class: late ? 'late' : null, 'data-who': g.id },
      h('span', null, h('strong', null, g.name), h('span', { class: 'small' + (late ? ' warn' : ' muted') }, ' ' + outWords(T, g))),
      may && h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await checkInNow(T, [g.id]); draw(); } }, 'Check in'))))
      : h('p', { class: 'muted' }, 'Everything is in.'));
  };
  const off = store.subscribe(r => { if (r !== 'status') draw(); });
  draw();
  return sheet('Who has what', body, { onClose: off });
}

// An item's history: each check-out and check-in, who did it and when, and whether its signature checks here.
export function historySheet(T, id) {
  const g = store.byId('gear', id); if (!g) return null;
  const body = h('div', { class: 'stack org-gear-sheet' }, h('p', { class: 'muted small' }, 'Checking…'));
  const s = sheet('History: ' + g.name, body);
  C.checked(T, g).then(({ list, current }) => {
    body.replaceChildren(
      current ? '' : h('p', { class: 'warn small' }, icon('warn'), ' Who has it now was written without a check-out that checks. Ask the team, then check it in or out again.'),
      h('ul', { class: 'org-gear-list' }, list.slice().reverse().map(({ e, ok }) => h('li', { 'data-entry': e.id, class: ok ? null : 'late' },
        h('span', null, h('strong', null, e.a === 'out' ? `Out to ${nameOf(T, e.to)}` : `In from ${nameOf(T, e.to)}`),
          h('span', { class: 'muted small' }, ` ${fmtShort(ymd(e.at))}, by ${nameOf(T, e.by)}` + (e.a === 'out' && e.due ? ` · due back ${fmtShort(e.due)}` : '')),
          !ok && h('span', { class: 'warn small' }, ' · not confirmed: its signature does not check'))))));
  }).catch(() => body.replaceChildren(h('p', { class: 'muted' }, 'The history could not be read.')));
  return s;
}
