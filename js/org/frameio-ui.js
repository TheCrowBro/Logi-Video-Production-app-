// Vdex for Organisations: a booking's Frame.io links on screen (B6; docs/organisations-design.md §15.22). Fetched by
// import() where a team's booking is drawn: in the Delivery part of its page (the shell's 'booking' hook) and on a
// freelancer's or guest's Shared with you card (js/org/roles-ui.js).
//
// Changing them is part of Enterprise: whoever may change the booking gets the button while the team is on it (its 30
// days' grace included). Links already there show to everyone who sees the booking, on any plan, and stay when
// Enterprise ends: then they can be opened, not changed. That is held here, on the device, only: the links are sealed
// with the booking, so the server cannot tell that there are any.
import { h, uid, toast, announce } from '../util.js';
import * as store from '../store.js';
import { FRAMEIO, ok, tidy, linksOf, nameOf } from './frameio.js';
import { merge3 } from './merge3.js';
import { flow, act, said, out, refusedOut } from './members.js';
import { css } from './where.js';
import { note } from './form-merge.js';

const enterprise = T => { const V = window.vdexTeam; return !!V && V.team === T && !!V.enterprise && V.enterprise(); };
// Who may change the booking they are on: the admins and members with Bookings, while the team takes changes.
const mayWrite = T => !!T && !!T.me && (T.me.role === 'admin' || T.me.role === 'member') && T.can('bookings') && T.can('edit') && !out(T);
export const mayEdit = T => mayWrite(T) && enterprise(T);
const NEEDS = 'Changing Frame.io links needs Enterprise.';
// Why they may not be changed now: '' when they may; null when it has been said already (out of the team, or the team
// takes no changes: each says so itself). Enterprise is named only when it is what is lacking.
const refusal = T => (refusedOut(T) || !T.gate() ? null : !mayWrite(T) ? 'You can no longer change this booking.' : !enterprise(T) ? NEEDS : '');

// list(links) → the links as a list, each opened in a new tab that learns nothing of Vdex; null when there are none.
export const list = links => (links.length ? h('ul', { class: 'org-frameio-list' }, links.map(r => h('li', null, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, nameOf(r))))) : null);

// shared(booking) → the links on a booking shared with a freelancer or guest, to open only; null when there are none.
export function shared(b) {
  const l = list(linksOf(b)); if (!l) return null;
  css('frameio');
  return h('div', { class: 'org-frameio' }, h('p', { class: 'small muted' }, 'Frame.io'), l);
}

// section(T, booking) → its links and, for one who may, the button to change them. Hidden while it has nothing to show;
// drawn again when the team's plan changes.
// The page is drawn again just after a Save has closed the sheet, so the button that opened it is another one by then:
// the focus goes to that one, unless it is somewhere else already.
let saved = null;
export function section(T, b) {
  css('frameio');
  const el = h('section', { class: 'card org-frameio', 'aria-label': 'Frame.io links' });
  const draw = () => {
    const links = linksOf(store.byId('bookings', b.id) || b), may = mayEdit(T);
    el.hidden = !links.length && !may; if (el.hidden) { el.replaceChildren(); return; }
    el.replaceChildren(...[
      h('h4', null, 'Frame.io'), list(links) || h('p', { class: 'muted small' }, 'No Frame.io links yet.'),
      may ? h('button', { class: 'btn ghost small', type: 'button', 'data-frameio-edit': '', 'data-fk': 'frameio-edit', onclick: () => editSheet(T, b.id) }, links.length ? 'Change Frame.io links' : 'Add Frame.io links')
        : mayWrite(T) ? h('p', { class: 'muted small', 'data-frameio-ro': '' }, NEEDS + ' These still open.') : null].filter(Boolean));
  };
  draw();
  if (saved && saved.id === b.id && Date.now() - saved.at < 3000) requestAnimationFrame(() => { const e = document.activeElement, to = el.querySelector('[data-frameio-edit]'); if (to && (!e || e === document.body)) to.focus({ preventScroll: true }); });
  const off = T.on('billing', () => (el.isConnected ? draw() : off()));
  return el;
}

// The links to change: a row each for its name and address, at most FRAMEIO.max of them.
export function editSheet(T, id) {
  const no = refusal(T); if (no !== '') { if (no) { toast(no); announce(no); } return null; }
  const start = store.byId('bookings', id); if (!start) return null;
  css('frameio');
  // (a row this build would not draw is still a row of the booking's: it is shown here, to put right or take out)
  const had = (Array.isArray(start.frameio) ? start.frameio : []).map(r => ({ ...r })), rows = had.map(r => ({ ...r }));
  const F = flow('Frame.io links', { keeps: true }), box = h('div', { class: 'org-frameio-rows' });
  const add = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { rows.push({ id: uid(), label: '', url: '' }); draw(); const i = box.querySelectorAll('input[type=url]'); i[i.length - 1].focus(); } }, 'Add another link');
  const full = h('span', { class: 'muted small', role: 'status' });
  const draw = () => {
    box.replaceChildren(...rows.map((r, i) => h('div', { class: 'org-frameio-row' },
      h('input', { type: 'url', maxLength: FRAMEIO.url, 'aria-label': `Link ${i + 1}: its Frame.io address`, placeholder: 'f.io/…', autocomplete: 'off', value: r.url || '', oninput: e => { r.url = e.target.value; } }),
      h('input', { type: 'text', maxLength: FRAMEIO.label, 'aria-label': `Link ${i + 1}: its name`, placeholder: 'Name (First cut…)', autocomplete: 'off', value: r.label || '', oninput: e => { r.label = e.target.value; } }),
      h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Remove link ${i + 1}`, onclick: () => { rows.splice(i, 1); draw(); (box.querySelectorAll('button')[Math.min(i, rows.length - 1)] || add).focus(); } }, 'Remove'))));
    add.disabled = rows.length >= FRAMEIO.max; full.textContent = add.disabled ? `A booking can have ${FRAMEIO.max} links.` : '';
  };
  if (!rows.length) rows.push({ id: uid(), label: '', url: '' });
  draw();
  F.step('Frame.io links',
    h('p', { class: 'muted small' }, 'Paste a review or share link from Frame.io. Everyone who sees this booking sees its links, and so do the freelancers and guests it is shared with. Frame.io decides who can watch.'),
    box, h('div', { class: 'actions' }, add), full,
    h('div', { class: 'actions' },
      act(F, 'Save', async () => {
        const mine = rows.map(r => ({ ...r, label: String(r.label || '').trim(), url: tidy(r.url) })).filter(r => r.url || r.label);
        const bad = mine.findIndex(r => !ok(r.url));
        if (bad >= 0) throw said(`${mine[bad].label ? `“${mine[bad].label}”` : `Link ${rows.findIndex(r => r.id === mine[bad].id) + 1}`} is not a Frame.io address. It starts with https://f.io/ or https://app.frame.io/`);
        const no = refusal(T); if (no === null) return; if (no) throw said(no);
        const now = store.byId('bookings', id); if (!now) throw said('This booking is no longer here.');
        // Links that came from another device while the sheet was open stay: what was changed here is put on top of them.
        // (An emptied list stays a list, so that a link added elsewhere at the same time merges with it by its row.)
        const met = merge3('booking', { frameio: had }, { frameio: mine }, { frameio: Array.isArray(now.frameio) ? now.frameio : [] }), all = met.merged.frameio;
        if (all.length > FRAMEIO.max) throw said(`Someone else added links meanwhile, and a booking can have ${FRAMEIO.max}. Remove some, or close this and open it again.`);
        saved = { id, at: Date.now() };
        store.upsert('bookings', { ...now, frameio: all, updatedAt: Date.now() });
        note(T, id, met.conflicts);   // (the same link changed on both sides: this one stands, theirs is kept to settle)
        const done = met.conflicts.length ? 'Frame.io links saved. Someone else changed the same link: see Changes that met, under Notices on the Team page.' : 'Frame.io links saved';
        toast(done); announce(done); F.close();
      }, 'btn primary', { team: T }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Cancel')));
  return F;
}
