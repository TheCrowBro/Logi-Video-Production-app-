// Vdex for Organisations: the Team page's Reports card (B3, ideas 22 and 6; docs/organisations-design.md §15.12). It
// offers each report this device may draw, and fetches the report itself (js/org/asset-report.js, js/org/use-report.js)
// only when it is opened. Both are worked out on this device from the team's records it holds: nothing is asked of
// the server for them and nothing is stored there.
//
// Who sees which: Insurance and assets, the admin on a device holding Equipment and Insurance; How things are used,
// the admin and members holding Bookings (each sees only the parts of it their pages allow), never a freelancer or a
// guest, who hold no page of the team's own.
import { h, toast } from '../util.js';
import { icon } from '../icons.js';

const outside = T => !!T && !!T.me && (T.me.role === 'freelancer' || T.me.role === 'guest');
export const mayAssets = T => !!T && !outside(T) && T.can('admin') && T.can('gear') && T.can('insurance');
export const mayUse = T => !!T && !outside(T) && T.can('bookings');

const MISSING = 'could not be opened. Check the connection and try again.';
const openAssets = T => import('./asset-report.js').then(m => m.open(T), () => toast('The report ' + MISSING));
const openUse = T => import('./use-report.js').then(m => m.open(T), () => toast('The report ' + MISSING));

// card(el, T) → cleanup: the card, drawn again when the team's log changes (a page given or taken away).
export function card(el, T) {
  const draw = () => {
    const a = mayAssets(T), u = mayUse(T);
    el.replaceChildren(...(!a && !u ? [] : [h('section', { class: 'card org-card org-reports', 'aria-labelledby': 'org-reports-h' },
      h('h2', { id: 'org-reports-h' }, 'Reports'),
      h('p', { class: 'muted small' }, 'Worked out on this device from what you can see of the team. Nothing is sent anywhere.'),
      h('div', { class: 'actions' },
        a && h('button', { class: 'btn ghost', type: 'button', 'data-report': 'assets', onclick: () => openAssets(T) }, icon('insurance'), ' Insurance and assets'),
        u && h('button', { class: 'btn ghost', type: 'button', 'data-report': 'use', onclick: () => openUse(T) }, icon('chart'), ' How things are used')))]));
  };
  draw();
  const off = T.on ? T.on('change', e => { if (e && e.log) draw(); }) : null;
  return () => { if (typeof off === 'function') off(); };
}
