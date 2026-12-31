import { h, groupBy, empty, fmtShort, todayISO, money, parseISO, ymd, daysUntil, sheet, toast, nodes, uid, moreButton, holdDelete, icon } from '../util.js';
import { exportAssetRegister } from '../backup.js';
import { db, upsert, remove, gearBookings, endOf, qtyOf, usedQty, totalValue, byId, touch, subscribe, personalDb, spaceShown, can } from '../store.js';
import { openForm } from '../form.js';

export const CATEGORIES = ['Camera', 'Lens', 'Lighting', 'Audio', 'Support', 'Grip', 'Drone', 'Monitoring', 'Power', 'Media', 'Accessories', 'Other'];
const S = { q: '', cat: '', loc: '', view: 'items' };
subscribe(r => { if (r === 'space') Object.assign(S, { q: '', cat: '', loc: '' }); });
// A category typed as one of the list's own, but for its capitals or a plural s ("drones", "LENS"), is that one: the
// page files items by it, and a venue's rules go by it (js/pages/venues.js).
const fold = c => String(c || '').trim().toLowerCase();
export const tidyCategory = c => { const t = String(c || '').trim(), f = fold(t); return CATEGORIES.find(x => [fold(x), fold(x) + 's', fold(x) + 'es'].includes(f)) || t; };
const catOf = g => tidyCategory(g.category) || 'Other'; // where the page files an item, however an older list spelt it
const noVals = () => window.logiHook?.('gear-money') === false; // (a team: values are Money's, js/org/shell.js)
// How many of an item a kit holds: never more than are owned now.
const kitQty = (k, g) => Math.min(usedQty(k, g.id), qtyOf(g));
// Every place an item has been put: offered as you type, and as filter chips.
const locations = () => [...new Set(db.gear.map(g => (g.location || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const PLACE_HINT = 'e.g. Studio shelf B, Van, Flight case 2, With Jo, At the repair shop';

function edit(g = {}) {
  openForm({
    title: g.id ? 'Edit equipment' : 'Add equipment',
    values: { qty: 1, ...g },
    fields: [
      { key: 'name', label: 'Item', required: true, placeholder: 'e.g. Sony FX6 body' },
      { key: 'category', label: 'Category', list: CATEGORIES },
      { key: 'serial', label: 'Serial number' },
      { key: 'location', label: 'Where it is', list: locations(), placeholder: PLACE_HINT, hint: 'Shelf, case, vehicle, person or shop. Your earlier answers are offered as you type.' },
      { key: 'qty', label: 'Quantity owned', type: 'number', min: 1, hint: 'Bought 4 of the same light? Enter 4 here.' },
      ...(noVals() ? [] : [{ key: 'value', label: 'Replacement value (each)', type: 'number' }]),
      { key: 'purchased', label: 'Purchased', type: 'date' },
      { key: 'warranty', label: 'Warranty until', type: 'date' },
      { key: 'serviceEvery', label: 'Service every (months)', type: 'number', min: 0, hint: 'Vdex reminds you when a service, clean or calibration is due.' },
      { key: 'firmware', label: 'Firmware version' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSave: v => upsert('gear', { ...v, category: tidyCategory(v.category), qty: Math.max(1, Math.floor(Number(v.qty)) || 1) }),
    onDelete: g.id ? () => remove('gear', g.id) : null,
  });
}

// Create / edit a reusable kit (a named set of equipment for a type of shoot).
export function editKit(k = {}) {
  openForm({
    title: k.id ? 'Edit kit' : 'New kit',
    values: k,
    fields: [
      { key: 'name', label: 'Kit name', required: true, placeholder: 'e.g. Interview set, Car shoot' },
      { key: 'description', label: 'Type of shoot' },
      { key: 'gear', qtyKey: 'gearQty', label: 'Equipment in this kit', type: 'checks', options: db.gear.map(g => ({ value: g.id, label: g.name, group: catOf(g), qtyMax: qtyOf(g) })).sort((a, b) => a.group.localeCompare(b.group)), empty: 'Add equipment first, then build kits from it.' },
      { key: 'notes', label: 'Notes / reminders', type: 'textarea', hint: 'Consumables, permits or things to buy or hire that are not in your inventory.' },
    ],
    onSave: v => upsert('kits', v),
    onDelete: k.id ? () => remove('kits', k.id) : null,
  });
}

function kitsView(sym) {
  // A copy is one's own kit: it does not carry the mark of the link the original came from (kit.shared), or the
  // sender's next link would find the copy by that mark and rewrite it.
  const dupe = k => upsert('kits', { ...k, id: undefined, shared: undefined, name: k.name + ' (copy)' });
  return h('div', null,
    h('p', { class: 'muted small' }, 'A kit is a saved list of gear for a type of shoot. Tick a kit when you create a booking and its equipment is added for you.'),
    db.kits.length
      ? h('div', { class: 'list' }, db.kits.map(k => {
        const items = (k.gear || []).map(id => db.gear.find(g => g.id === id)).filter(Boolean);
        const value = items.reduce((s, g) => s + (Number(g.value) || 0) * kitQty(k, g), 0);
        const units = items.reduce((s, g) => s + kitQty(k, g), 0);
        const groups = groupBy(items, catOf);
        return holdDelete(h('div', { class: 'card kit-card', 'data-id': k.id },
          h('div', { class: 'card-row' },
            h('div', { class: 'grow' }, h('strong', null, k.name), h('div', { class: 'muted small' }, [k.description, `${units} item${units === 1 ? '' : 's'}`, !noVals() && money(value, sym)].filter(Boolean).join(' · '))),
            h('button', { class: 'icon-btn', 'aria-label': 'Print or export a gear list of ' + k.name, title: 'Print / export', 'data-fk': 'kit-list-' + k.id, onclick: () => gearList('openKitList', k.id) }, icon('print')),
            h('button', { class: 'icon-btn', 'aria-label': 'Duplicate ' + k.name, onclick: () => dupe(k) }, icon('copy')),
            h('button', { class: 'icon-btn', 'aria-label': 'Edit ' + k.name, onclick: () => editKit(k) }, icon('edit'))),
          [...groups].map(([cat, list]) => h('div', { class: 'kit-line' }, h('b', null, cat + ': '), list.map(g => g.name + (kitQty(k, g) > 1 ? ` ×${kitQty(k, g)}` : '')).join(', '))),
          k.notes && h('div', { class: 'muted small prewrap' }, k.notes)), 'kit', k.name, () => remove('kits', k.id));
      }))
      : empty('No kits yet. Build one for each kind of job you take on.', h('button', { class: 'btn primary', onclick: () => editKit() }, 'Create a kit')));
}

// Sharing the list with a workmate, adding one a workmate shared, and importing a list kept somewhere else: each loads
// on first use (js/share-out.js, js/share-add.js, js/gear-import-ui.js).
// A team's storage is its server's text quota: when it is full, that is said here (not the import's words about this device).
const importList = () => (spaceShown() && !can('room') ? toast(`Your team’s storage is full, so nothing can be imported until room is made${can('admin') ? '' : ': ask your admin'}.`)
  : import('../gear-import-ui.js').then(m => m.openGearImport()).catch(e => toast('Could not open the import: ' + (e.message || e))));
const shareList = () => import('../share-out.js').then(m => m.openGearShare()).catch(e => toast('Could not open sharing: ' + (e.message || e)));
// Gear lists to print or export, with Out and In boxes (js/gear-list.js): the builder, and each kit's own.
const gearList = (fn, ...args) => import('../gear-list.js').then(m => m[fn](...args)).catch(e => toast('Could not open the gear list: ' + (e.message || e)));
const addFromLink = () => import('../share-add.js').then(m => m.openAddFromLink()).catch(e => toast('Could not open that: ' + (e.message || e)));
// Opens the Items list with nothing filtered away, on the items given: where equipment that was just added lands.
// drawn: the caller changed the data a moment ago, so this page is about to be redrawn anyway and is not drawn twice
// (with thousands of items a draw takes long enough to notice).
export async function showItems(ids = [], { drawn = false } = {}) {
  Object.assign(S, { q: '', cat: '', loc: '', view: 'items' });
  const here = window.logiPage() === 'gear';
  await window.logiGo('gear'); if (!(drawn && here)) touch();
  setTimeout(() => { const cards = ids.map(id => document.querySelector(`.gear-card[data-id="${CSS.escape(id)}"]`)).filter(Boolean); cards.forEach(c => c.classList.add('just-added')); if (cards[0]) cards[0].scrollIntoView({ block: 'center' }); }, 60);
}

// How tall each card of a long list stood when it was last drawn, inside its padding and border: the next draw starts
// from these, so a change leaves the same items in sight (as js/pages/crew.js does; that page is fetched on its own).
const tall = new Map(), long = root => [...root.querySelectorAll('.gear-many .gear-card')];
const keepTall = root => {
  const els = long(root); if (!els.length) return;
  const s = getComputedStyle(els[0]), edge = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((n, k) => n + parseFloat(s[k]), 0);
  for (const el of els) tall.set(el.dataset.id, el.getBoundingClientRect().height - edge);
};

export const gear = {
  id: 'gear', label: 'Equipment',
  render(root) {
    const sym = db.profile.currency || '$';
    const draw = () => {
      const today = todayISO();
      const cats = [...new Set(db.gear.map(catOf))].sort();
      // A filter whose control is no longer drawn (its category or place has gone, the list is too short for the search
      // box) is let go, or the list would say "No matches." with nothing on the page to clear it.
      if (S.cat && !(cats.length > 1 && cats.includes(S.cat))) S.cat = '';
      if (S.loc && !locations().includes(S.loc)) S.loc = '';
      if (db.gear.length <= 5) S.q = '';
      const q = S.q.toLowerCase();
      const list = db.gear.filter(g => (!S.cat || catOf(g) === S.cat) && (!S.loc || (g.location || '').trim() === S.loc) && (!q || `${g.name} ${g.serial} ${g.notes} ${g.location || ''}`.toLowerCase().includes(q)));
      const groups = [...groupBy(list, catOf)].sort((a, b) => a[0].localeCompare(b[0]));
      const total = db.gear.reduce((s, g) => s + totalValue(g), 0);
      const units = db.gear.reduce((s, g) => s + qtyOf(g), 0);
      const out = db.gear.filter(g => gearBookings(g.id).some(b => endOf(b) >= today)).length;

      root.replaceChildren(h('div', { class: db.gear.length > 200 ? 'gear-many' : null }, // a long list is laid out as it scrolls into view (styles.css)
        // The page's tools in More (js/util.js moreButton), so the top of the page is its heading and + Add.
        h('div', { class: 'page-head' }, h('h1', null, 'Equipment'), h('div', { class: 'actions' },
          moreButton([
            db.gear.length > 0 && { ico: icon('clipboard', 'key'), label: 'Gear list…', sub: 'Print or export a list with Out and In boxes', onclick: () => gearList('openGearListBuilder'), fk: 'gear-list' },
            { ico: icon('import', 'key'), label: 'Import…', sub: 'Bring in a kit list from a spreadsheet or pasted text', onclick: importList, fk: 'gear-import' },
            db.gear.length > 0 && { ico: icon('share', 'key'), label: 'Share…', sub: 'Send the list, a kit or chosen items by link or QR code', onclick: shareList },
            { ico: icon('link', 'key'), label: 'Add from a link', sub: 'An equipment list someone shared with you from Vdex', onclick: addFromLink },
            { ico: icon('receipt', 'key'), label: 'Asset register (CSV)', sub: 'Serial numbers, values and service dates, for the insurer', onclick: () => exportAssetRegister() },
          ], { name: 'More equipment tools', fk: 'gear-more' }),
          h('button', { class: 'btn primary', onclick: () => (S.view === 'kits' ? editKit() : edit()) }, S.view === 'kits' ? '+ New kit' : '+ Add'))),
        h('div', { class: 'seg', role: 'tablist' },
          h('button', { class: S.view === 'items' ? 'on' : '', role: 'tab', 'aria-selected': S.view === 'items', onclick: () => { S.view = 'items'; draw(); } }, `Items (${db.gear.reduce((s, g) => s + qtyOf(g), 0)})`),
          h('button', { class: S.view === 'kits' ? 'on' : '', role: 'tab', 'aria-selected': S.view === 'kits', onclick: () => { S.view = 'kits'; draw(); } }, `Kits (${db.kits.length})`)),
        S.view === 'kits' ? kitsView(sym) : [
        window.logiHook?.('gear-page'), // (a team's notice: B3, idea 15)
        serviceAlerts().length > 0 && h('div', { class: 'warn small' }, h('strong', null, icon('service'), ' Due: '), serviceAlerts().map(x => `${x.g.name} (${x.states.map(st => st.text.toLowerCase()).join(', ')})`).join(' · ')),
        db.gear.length > 0 && h('div', { class: 'stats' },
          stat(units, 'items'), noVals() ? null : stat(money(total, sym), 'total value'), stat(out, 'booked ahead')),
        db.gear.length > 5 && h('input', { class: 'search', type: 'search', placeholder: 'Search kit, serial or place…', value: S.q, 'aria-label': 'Search equipment', oninput: e => { S.q = e.target.value; draw(); const i = root.querySelector('.search'); i.focus(); i.setSelectionRange(S.q.length, S.q.length); } }),
        cats.length > 1 && h('div', { class: 'chips' },
          h('button', { class: 'chip' + (!S.cat ? ' on' : ''), 'aria-pressed': !S.cat, onclick: () => { S.cat = ''; draw(); } }, 'All'),
          cats.map(c => h('button', { class: 'chip' + (S.cat === c ? ' on' : ''), 'aria-pressed': S.cat === c, onclick: () => { S.cat = S.cat === c ? '' : c; draw(); } }, c))),
        locations().length > 0 && h('div', { class: 'chips loc-chips', 'aria-label': 'Filter by place' },
          h('button', { class: 'chip' + (!S.loc ? ' on' : ''), 'aria-pressed': !S.loc, onclick: () => { S.loc = ''; draw(); } }, 'Anywhere'),
          locations().map(l => h('button', { class: 'chip' + (S.loc === l ? ' on' : ''), 'aria-pressed': S.loc === l, onclick: () => { S.loc = S.loc === l ? '' : l; draw(); } }, icon('venues'), ' ' + l))),
        groups.length
          ? groups.map(([cat, items]) => h('section', { class: 'block' }, h('h3', null, cat),
            h('div', { class: 'list' }, items.sort((a, b) => a.name.localeCompare(b.name)).map(item => card(item, today, sym)))))
          : empty(db.gear.length ? 'No matches.' : 'Log every camera, lens, light and mic you own. Then assign them to shoots on the Bookings page.', db.gear.length ? null : h('div', { class: 'actions center' }, h('button', { class: 'btn primary', onclick: () => edit() }, 'Add first item'), h('button', { class: 'btn ghost', onclick: importList }, icon('import'), ' Import a list you already have')))]));
      for (const el of long(root)) if (tall.has(el.dataset.id)) el.style.containIntrinsicSize = `auto ${tall.get(el.dataset.id)}px`;
      if (window.logiHook) window.logiHook('gear', root); // in a team: who has what (B3a)
    };
    draw();
    return () => keepTall(root);
  },
};

// For the search (js/search.js): the items, or the kits, with nothing filtered away, so the one it opens is listed.
export const addNew = () => edit(); // (js/favs.js)
export const showAll = (view = 'items') => { Object.assign(S, { q: '', cat: '', loc: '', view }); };
const stat = (v, l) => h('div', { class: 'stat' }, h('b', null, v), h('span', null, l));

/* -------------------------------- service log -------------------------------- */
// Per-item history of services, cleans, repairs, firmware updates and calibrations, with a service interval and the
// warranty date, so the Equipment page can say what is due before a shoot does.
export const LOG_KINDS = [['service', 'Service', 'service'], ['clean', 'Sensor / lens clean', 'clean'], ['calibration', 'Calibration', 'target'], ['check', 'Check / test', 'check'], ['repair', 'Repair', 'repair'], ['firmware', 'Firmware update', 'firmware'], ['other', 'Other', 'notes']]; // (the third is its mark)
const kindLabel = (k, i = 1) => (LOG_KINDS.find(x => x[0] === k) || LOG_KINDS[6])[i];
const state = s => [icon(s.level === 'due' ? 'warn' : 'soon'), ' ' + s.text];
// The same day n months on; where that month is shorter (31 January + 1 month), its last day.
export const monthsLater = (iso, n) => { const d = parseISO(iso), first = new Date(d.getFullYear(), d.getMonth() + Number(n), 1), last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(); return ymd(new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last))); };
export const lastService = g => (g.log || []).filter(e => ['service', 'clean', 'calibration', 'check'].includes(e.kind) && e.date).map(e => e.date).sort().pop() || '';
export const serviceDue = g => { const every = Number(g.serviceEvery) || 0; if (!every) return ''; const from = lastService(g) || g.purchased; return from ? monthsLater(from, every) : ''; };
export function serviceState(g) {
  if (g.condition === 'retired') return []; // (retired in a team: B3b)
  const out = [], due = serviceDue(g), today = todayISO();
  if (due && due <= today) out.push({ level: 'due', text: `Service overdue (was due ${fmtShort(due)})` });
  else if (due && daysUntil(due) <= 30) out.push({ level: 'soon', text: `Service due ${fmtShort(due)}` });
  if (g.warranty) { const d = daysUntil(g.warranty); if (d < 0 && d >= -30) out.push({ level: 'soon', text: `Warranty ended ${fmtShort(g.warranty)}` }); else if (d >= 0 && d <= 60) out.push({ level: 'soon', text: `Warranty ends ${fmtShort(g.warranty)}` }); }
  return out;
}
export const serviceAlerts = (list = db.gear) => list.map(g => ({ g, states: serviceState(g) })).filter(x => x.states.length);
function addLogEntry(g, onDone) {
  openForm({ title: 'Log entry: ' + g.name, values: { date: todayISO(), kind: 'service', note: '', cost: '', firmware: '' },
    fields: [{ key: 'date', label: 'Date', type: 'date', required: true }, { key: 'kind', label: 'What', type: 'select', options: LOG_KINDS }, { key: 'note', label: 'Notes', type: 'textarea', rows: 2, placeholder: 'Where, what was done, who did it…' }, { key: 'cost', label: 'Cost', type: 'number', min: 0, step: 'any' }, { key: 'firmware', label: 'Firmware now (optional)', placeholder: 'Updates the item’s firmware version' }],
    onSave: v => { const cur = byId('gear', g.id); upsert('gear', { ...cur, log: [...(cur.log || []), { id: uid(), date: v.date, kind: v.kind, note: v.note, cost: v.cost }], ...(v.firmware ? { firmware: v.firmware } : {}) }); toast('Logged'); onDone && onDone(); } });
}
export function serviceSheet(g0) {
  const body = h('div', { class: 'stack' });
  let close = () => {};
  const draw = () => {
    const g = byId('gear', g0.id); if (!g) return close();
    const entries = [...(g.log || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const states = serviceState(g), due = serviceDue(g);
    body.replaceChildren(...nodes(
      states.length ? states.map(s => h('p', { class: 'warn small' }, state(s))) : h('p', { class: 'small muted' }, [due ? `Next service due ${fmtShort(due)}` : 'No service interval set', g.warranty ? `warranty until ${fmtShort(g.warranty)}` : null, g.firmware ? `firmware ${g.firmware}` : null].filter(Boolean).join(' · ')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => addLogEntry(g, draw) }, '+ Log an entry'), h('button', { class: 'btn ghost small', onclick: () => { close(); edit(g); } }, 'Edit item (interval, warranty, firmware)')),
      entries.length ? h('div', { class: 'list' }, ...entries.map(e => holdDelete(h('div', { class: 'card card-row' }, h('div', null, h('strong', null, icon(kindLabel(e.kind, 2)), ' ' + kindLabel(e.kind)), h('div', { class: 'muted small' }, [e.date && fmtShort(e.date), e.cost !== '' && e.cost != null && money(e.cost, db.profile.currency || '$'), e.note].filter(Boolean).join(' · '))),
        h('button', { class: 'icon-btn', 'aria-label': 'Remove entry', onclick: () => { if (confirm('Remove this entry?')) { upsert('gear', { ...byId('gear', g.id), log: (byId('gear', g.id).log || []).filter(x => x.id !== e.id) }); draw(); } } }, icon('close'))),
        'log entry', [kindLabel(e.kind), e.date && fmtShort(e.date)].filter(Boolean).join(' · '), () => { const cur = byId('gear', g.id); if (!cur) return false; const done = upsert('gear', { ...cur, log: (cur.log || []).filter(x => x.id !== e.id) }); draw(); return done; })))
        : h('p', { class: 'muted' }, 'Nothing logged yet. Services, sensor cleans, repairs, firmware updates and calibrations go here, so you know when each item was last looked after.')));
  };
  ({ close } = sheet('Service log: ' + g0.name, body));
  draw();
}
// A quiet reminder at most every three days when something is overdue.
export function serviceNudge() {
  const due = serviceAlerts(personalDb().gear).filter(x => x.states.some(s => s.level === 'due')); // the person's own kit (§22.5)
  if (!due.length) return;
  let last = 0; try { last = Number(localStorage.getItem('logi-service-nudge')) || 0; } catch { /* ignore */ }
  if (Date.now() - last < 3 * 864e5) return;
  try { localStorage.setItem('logi-service-nudge', String(Date.now())); } catch { /* ignore */ }
  setTimeout(() => toast(`${due.length} item${due.length === 1 ? ' is' : 's are'} overdue for service. Equipment page.`), 2500);
}


// Where an item is right now. Tapping the place on its card changes it in one go, for loading the van or lending a lens.
export function moveItem(g) {
  openForm({ title: `Where is ${g.name}?`, values: { location: g.location || '' }, saveLabel: 'Save',
    fields: [{ key: 'location', label: 'Where it is', list: locations(), placeholder: PLACE_HINT, hint: 'Leave it empty when there is nothing to say.' }],
    onSave: v => { const place = (v.location || '').trim(); upsert('gear', { ...byId('gear', g.id), location: place }); toast(place ? `${g.name}: ${place}` : 'Place cleared'); } });
}
function card(g, today, sym) {
  const all = gearBookings(g.id);
  const ahead = all.filter(b => endOf(b) >= today);
  const past = all.length - ahead.length;
  return holdDelete(h('div', { class: 'card gear-card', 'data-id': g.id },
    h('div', { class: 'card-row' },
      h('div', { class: 'grow' }, h('strong', null, g.name), h('div', { class: 'muted small' }, [qtyOf(g) > 1 && `${qtyOf(g)} owned`, g.serial && 'S/N ' + g.serial, g.value !== '' && g.value != null && money(g.value, sym) + (qtyOf(g) > 1 ? ' each' : '')].filter(Boolean).join(' · ')),
        h('button', { class: 'chip loc-chip' + (g.location ? '' : ' empty'), type: 'button', 'aria-label': `Where ${g.name} is`, title: 'Change where it is', onclick: () => moveItem(g) }, icon('venues'), ' ' + (g.location || 'Where is it?'))),
      // How booked it is and the two buttons stay together: where the name would be squeezed beside them (a 320 px
      // phone, large text) they take the line below it as one (.gear-acts in styles.css).
      h('div', { class: 'gear-acts' },
        h('span', { class: 'pill ' + (ahead.length ? 'st-confirmed' : 'st-delivered') }, ahead.length ? `${ahead.length} booked` : 'Free'),
        h('button', { class: 'icon-btn', 'aria-label': 'Service log for ' + g.name, title: 'Service log', onclick: () => window.logiHook?.('gear-log', g) || serviceSheet(g) }, icon('service')),
        h('button', { class: 'icon-btn', 'aria-label': 'Edit ' + g.name, onclick: () => edit(g) }, icon('edit')))),
    serviceState(g).map(st => h('div', { class: (st.level === 'due' ? 'warn' : 'note') + ' small' }, state(st))),
    window.logiHook?.('gear-card', g),
    ahead.length > 0 && h('ul', { class: 'bk-list' }, ahead.slice(0, 5).map(b => h('li', null, h('b', null, fmtShort(b.date) + (endOf(b) > b.date ? ' – ' + fmtShort(endOf(b)) : '')), (usedQty(b, g.id) > 1 ? ` ×${usedQty(b, g.id)}` : ''), ' — ', b.title, b.client && h('span', { class: 'muted' }, ` (${b.client})`)))),
    past > 0 && h('div', { class: 'muted small' }, `Used on ${past} past shoot${past > 1 ? 's' : ''}`),
    g.notes && h('div', { class: 'muted small prewrap' }, g.notes)), 'item', g.name, () => remove('gear', g.id));
}
