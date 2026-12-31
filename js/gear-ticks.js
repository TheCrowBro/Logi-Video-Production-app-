// A booking's gear list, ticked off on screen (B3a, idea 16): beside the list to print (js/gear-list.js), each item has
// Out (packed) and In (returned), tapped as the kit leaves and as it comes back, kept on the booking (`gearTicks`:
// { out: { <gear id>: time }, in: { <gear id>: time } }) so every device that shows the booking shows the same ticks.
// In a team, Scan ticks the item whose label it reads, as a tap does: Out first, then In. Loaded with the gear list.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import * as util from './util.js';
import { byId, update, subscribe, usedQty } from './store.js';
import * as store from './store.js';
const spaceShown = () => (store.spaceShown ? store.spaceShown() : null); // (newer than 1.6.0: tools/compat-any.mjs)

const unpressed = draw => (util.unpressed ? util.unpressed(draw) : draw());
const ticksOf = b => { const t = b && b.gearTicks && typeof b.gearTicks === 'object' ? b.gearTicks : {}; const m = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}); return { out: m(t.out), in: m(t.in) }; };
export const ticked = (b, gid, which) => !!ticksOf(b)[which][gid];
// May this viewer tick? Always in one's own Vdex. In a team, as the team takes a change to a booking: an admin, or a
// member with Bookings, while the team takes changes (a guest only looks, B2; a write would be refused and undone).
// Known once the team's modules answer (they are already loaded while a team is shown): `may` { id, v, shut } for that
// team; `shut`: the team takes no changes now (read-only, e.g. billing lapsed), which is said as that, not as a role.
let may = null;
const mayTick = () => { const id = spaceShown(); return !id || (!!may && may.id === id && may.v); };
function whoMay(then) {
  const id = spaceShown(); if (!id) return;
  Promise.all([import('./org/space.js'), import('./org/proto.js')]).then(([sp, P]) => {
    const T = (window.vdexTeam && window.vdexTeam.team) || sp.current(), v = !!T && spaceShown() === id && T.can('bookings') && T.can('edit') && !!T.me && P.mayWriteKind(T.me.role, 'booking'), shut = !!T && !T.can('edit');
    if (!may || may.id !== id || may.v !== v || may.shut !== shut) { may = { id, v, shut }; then(); }
  }).catch(() => {});
}

// Ticks (or unticks) one item's Out or In on the booking. → true when the booking holds the item and it was ticked
// (false too for a viewer who may not tick: nothing is written).
export function setTick(bid, gid, which, on) {
  if (!mayTick()) return false;
  const b = byId('bookings', bid); if (!b || !(b.gear || []).includes(gid) || (which !== 'out' && which !== 'in')) return false;
  if (ticked(b, gid, which) === !!on) return true;
  update(d => {
    const x = d.bookings.find(y => y.id === bid); if (!x) return;
    const t = ticksOf(x), next = { out: { ...t.out }, in: { ...t.in } };
    if (on) next[which][gid] = Date.now(); else delete next[which][gid];
    x.gearTicks = next; x.updatedAt = Date.now();
  });
  return true;
}
// What a scan does on an open list: the item's Out if it is not ticked yet, else its In. → false: not on this list.
export function tickNext(bid, gid) {
  const b = byId('bookings', bid); if (!b || !(b.gear || []).includes(gid)) return false;
  return setTick(bid, gid, ticked(b, gid, 'out') ? 'in' : 'out', true);
}

// The card on the booking's gear list sheet.
export function ticksCard(bid) {
  const el = h('section', { class: 'card gl-ticks', 'aria-labelledby': 'gl-ticks-h' });
  const draw = () => {
    whoMay(draw);
    const b = byId('bookings', bid); if (!b || (spaceShown() && !(may && may.id === spaceShown()))) { el.replaceChildren(); return; }
    const w = mayTick();
    const items = (b.gear || []).map(id => byId('gear', id)).filter(Boolean);
    const n = which => items.filter(g => ticked(b, g.id, which)).length;
    const btn = (g, which) => { const on = ticked(b, g.id, which), label = which === 'out' ? 'Out' : 'In';
      return h('button', { class: 'chip' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on, 'aria-label': `${label}: ${g.name}`, 'data-tick': which + ':' + g.id, disabled: !w, onclick: () => setTick(bid, g.id, which, !on) }, on ? [icon('check'), ' '] : '', label); };
    el.replaceChildren(...[ // (replaceChildren, unlike h, would show a `false` as the word "false": left out)
      h('h3', { id: 'gl-ticks-h' }, 'Packed and returned'),
      h('p', { class: 'small muted' }, items.length ? `${n('out')} of ${items.length} out · ${n('in')} of ${items.length} back. ` + (w ? 'Tap Out as each item is packed and In as it comes back.' : may && may.shut ? 'The team is not taking changes right now.' : 'The team’s admins and members with Bookings tick them.') : 'No equipment on this booking.'),
      spaceShown() && w && items.length > 0 && h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-tick-scan': '', onclick: () => scan(bid) }, icon('scan'), ' Scan to tick')),
      items.length > 0 && h('ul', { class: 'gl-tick-list' }, items.map(g => h('li', null, h('span', null, g.name, usedQty(b, g.id) > 1 ? ` ×${usedQty(b, g.id)}` : ''), h('span', { class: 'gl-tick-btns' }, btn(g, 'out'), btn(g, 'in')))))].filter(Boolean));
  };
  const off = subscribe(r => { if (!el.isConnected) { off(); return; } if (r !== 'status') unpressed(draw); }); // (put on the page at once: gone with it)
  draw();
  if (!document.getElementById('gl-ticks-css')) document.head.append(h('style', { id: 'gl-ticks-css' }, '.gl-ticks{display:grid;gap:6px}.gl-ticks h3{margin:0}.gl-tick-list{list-style:none;margin:0;padding:0;display:grid;gap:4px}.gl-tick-list li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;overflow-wrap:anywhere}.gl-tick-btns{display:flex;gap:6px}'));
  return el;
}

// Scan to tick (a team's labels: js/org/scan.js): each label read ticks its item on this booking's list.
function scan(bid) {
  const T = window.vdexTeam && window.vdexTeam.team;
  Promise.all([import('./org/scan.js'), import('./org/space.js')]).then(([S, sp]) => S.scanSheet(T || sp.current(), { title: 'Scan to tick', onItem: g => tickNext(bid, g.id) || (toast(mayTick() ? `${g.name} is not on this booking’s list.` : 'The team’s admins and members with Bookings tick the list.'), false) }))
    .catch(e => toast('Scan could not be opened: ' + (e.message || e)));
}
