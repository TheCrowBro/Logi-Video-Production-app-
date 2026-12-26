// Vdex for Organisations: the Team page's "Storage" card (idea 24). Every member sees the team's room for files with the
// extra storage it has bought; the admin also sees what each kind of thing takes on the team's server (GET …/space:
// sizes the server already holds, summed; it opens nothing), the storage purchases, and Add storage for each size on
// sale (a yearly subscription of its own, bought like seats: js/org/billing.js buy()). Loaded by js/pages/team.js with
// import() only, while a team is open.
import { h } from '../util.js';
import { ADDON, LIMITS } from './proto.js';
import { bill, buy, sells, priceOf, money } from './billing.js';
import { dateOf, plural } from './members.js';
import { storeApp } from './where.js';

const GiB = 1024 ** 3;
const bytes = n => { n = Number(n) || 0; return n >= GiB ? (n / GiB).toFixed(1) + ' GiB' : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MiB' : n >= 1024 ? Math.round(n / 1024) + ' KiB' : n + ' bytes'; };
const NAMES = { team: 'Team settings and people', bookings: 'Bookings', crew: 'Contacts: crew', clients: 'Contacts: clients and companies', gear: 'Equipment', venues: 'Venues', money: 'Money', insurance: 'Insurance', tcnotes: 'TC Notes' };
const pageName = s => NAMES[s] || s;
const one = (label, x) => h('li', { class: 'small' }, `${label}: ${bytes(x && x.bytes)}${x && x.count ? ' (' + plural(x.count, 'item') + ')' : ''}`);

// card(el, team) → destroy()
export function card(el, team) {
  let dead = false, space = null;
  const box = h('section', { class: 'card org-card org-storage', 'aria-labelledby': 'org-storage-h' });
  const draw = () => {
    if (dead) return;
    const b = bill(team) || {}, admin = team.can('admin'), u = team.usage(), extra = Number(b.storage) || 0;
    box.replaceChildren(h('h2', { id: 'org-storage-h' }, 'Storage'),
      h('p', { class: 'small org-storage-room' }, `Files: ${bytes(u.files)} of ${bytes(u.quota.files)} used${extra ? `, with ${extra} GiB of extra storage` : ''}.`));
    if (!admin) return;
    if (space) {
      const pages = Object.keys(space.pages || {}).sort();
      box.append(h('h3', { class: 'small' }, 'What takes the room'),
        h('ul', { class: 'org-list org-storage-kinds' },
          ...pages.map(s => one(pageName(s), space.pages[s])),
          one('Team chat', space.chat && space.chat.general), one('Bookings’ chats', space.chat && space.chat.bookings),
          one('Files in the team chat', space.files && space.files.general), one('Files in bookings’ chats', space.files && space.files.bookings),
          ...(space.chat && space.chat.departments ? [one('Departments’ chats', space.chat.departments)] : []), ...(space.files && space.files.departments ? [one('Files in departments’ chats', space.files.departments)] : [])));
    }
    const subs = Array.isArray(b.storageSubs) ? b.storageSubs : [];
    if (subs.length && !storeApp()) box.append(h('ul', { class: 'org-list org-storage-subs' }, subs.map(s => h('li', null, `${(ADDON.sizes[s.kind] || 0) * (s.qty || 1)} GiB of extra storage, paid until ${dateOf(s.until)}`))));
    const sale = Array.isArray(b.sellStorage) ? b.sellStorage.filter(k => ADDON.sizes[k]) : [], paying = b.state === 'paid' || b.state === 'late';
    if (sells() && paying && sale.length) {
      const words = h('p', { class: 'muted small org-storage-price' }, `Extra storage, each a yearly subscription of its own, up to ${LIMITS.storageAddGiB.toLocaleString('en-US')} GiB in all. To have less, cancel one at Link, where you paid: its room goes at the end of its year, and nothing is deleted.`);
      const btns = sale.map(k => h('button', { class: 'btn ghost', type: 'button', 'data-store': k, onclick: () => buy(team, k) }, `Add ${ADDON.sizes[k]} GiB`));
      priceOf().then(p => { if (dead || !p || !p.storage) return; words.append(' ', ...sale.filter(k => p.storage[k]).map(k => `${ADDON.sizes[k]} GiB: ${money(p.storage[k], 'a year')}. `)); });
      box.append(words, h('div', { class: 'actions' }, ...btns));
    }
  };
  const load = async () => { if (!team.can('admin')) return; try { const s = await team.space(); if (s) { space = s; draw(); } } catch (e) { console.warn('org:', e); } };
  const off = team.on('billing', draw);
  el.append(box); draw(); load();
  return () => { dead = true; off(); box.remove(); };
}
