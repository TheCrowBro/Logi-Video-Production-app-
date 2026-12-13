// Vdex for Organisations: the Team page's "Rate cards" card (B4c, idea 7; docs/organisations-design.md §15.16). Shown
// only on a device that holds Money: the team's cards, the default first, each with its clients and how many rates it
// holds. The admin makes, changes and deletes them; a member with Money reads them. What a card holds is worked out on
// the device (js/org/rates.js) and offered on a team booking's suggested quote and invoice lines and to a person hired
// onto a booking; every figure offered stays editable. The personal price list (js/price-list.js) is the personal app's
// and is not touched. Loaded by js/pages/team.js with import() only, while a team is open.
import { h, toast } from '../util.js';
import * as store from '../store.js';
import { RATES } from './proto.js';
import { flow, act, said, plural, refusedOut, out } from './members.js';
import { css } from './where.js';
import { cards, defaultCard, amount, newId, UNIT_WORDS, WHAT_WORDS, rowsFromTable } from './rates.js';

const fmt = (n, cur) => (n == null ? '' : (cur ? cur + ' ' : '') + Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const sorted = db => { const d = defaultCard(db); return cards(db).slice().sort((a, b) => (a === d ? -1 : b === d ? 1 : a.name.localeCompare(b.name))); };
const may = T => T.can('admin') && !out(T);
const refOf = (T, r) => (r.what === 'gear' ? ((T.db && Array.isArray(T.db.gear) ? T.db.gear.find(g => g && g.id === r.ref) : null) || {}).name || 'An item you cannot see' : r.ref || '');

// card(el, team) → destroy()
export function card(el, T) {
  css('people'); css('rates');
  const draw = () => {
    if (!T.can('money')) { el.replaceChildren(); return; }   // (only with Money: rates are money)
    const db = store.db, list = sorted(db), def = defaultCard(db), admin = may(T), ready = T.plansReady !== false;
    el.replaceChildren(h('section', { class: 'card org-card org-rates', 'aria-labelledby': 'org-rates-h' },
      h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-rates-h' }, 'Rate cards'), admin && ready ? h('button', { class: 'btn ghost', type: 'button', 'data-rate-new': '', onclick: () => editSheet(T, '') }, 'New rate card') : null),
      list.length ? h('ul', { class: 'org-people-list org-rate-list' }, list.map(c => h('li', { class: 'org-rate', 'data-rate': c.name },
        h('p', null, h('strong', null, c.name), c === def ? h('span', { class: 'org-rate-def' }, ' Default') : null, h('span', { class: 'muted small' }, ' · ' + plural((c.rows || []).length, 'rate') + (c.currency ? ' · ' + c.currency : '') + (amount(c.tax) != null ? ` · ${c.taxLabel || 'Tax'} ${amount(c.tax)}%` : ''))),
        (c.clients || []).length ? h('p', { class: 'muted small' }, 'For ' + c.clients.join(', ')) : null,
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-rate-open': '', 'aria-label': `${admin && ready ? 'Change' : 'Open'} ${c.name}`, onclick: () => (admin && ready ? editSheet(T, c.id) : viewSheet(T, c.id)) }, admin && ready ? 'Change' : 'Open'))))) :
        h('p', { class: 'muted small' }, admin ? 'Your team’s prices for each crew role and each item or category of equipment: day, half day, hour, overtime and kit fee. A booking’s suggested quote and invoice lines start from them; every figure stays editable.' : 'Your admin has not made any rate cards.'),
      !ready && admin ? h('p', { class: 'muted small org-rate-wait' }, 'Rate cards can be made once every device in the team has the newest Vdex.') : null,
      list.length ? h('p', { class: 'muted small' }, 'Seen only by those with Money. A card that names a client prices that client’s bookings; the default prices the rest.') : null));
  };
  draw();
  const offs = [T.on('change', () => { if (el.isConnected) draw(); })];
  return () => offs.forEach(f => f());
}

// A card, to read (a member with Money).
function viewSheet(T, id) {
  const c = cards(store.db).find(x => x.id === id); if (!c) return null;
  const F = flow(c.name);
  F.step(c.name,
    (c.clients || []).length ? h('p', null, 'For ' + c.clients.join(', ')) : h('p', { class: 'muted small' }, c === defaultCard(store.db) ? 'The team’s default card.' : 'For no client by name.'),
    h('ul', { class: 'org-rate-rows' }, (c.rows || []).map(r => h('li', null, h('strong', null, refOf(T, r)), h('span', { class: 'muted small' }, ' ' + WHAT_WORDS[r.what]),
      h('p', { class: 'small' }, RATES.units.filter(u => amount(r[u]) != null).map(u => `${UNIT_WORDS[u]} ${fmt(amount(r[u]), c.currency)}`).join(' · ') || 'No rates')))),
    c.notes ? h('p', { class: 'small' }, c.notes) : null);
  return F;
}

// New rate card, or Change one: name, currency and tax, the clients it is for, whether it is the default, and its rows.
export function editSheet(T, id) {
  if (refusedOut(T) || !may(T)) return null;
  css('people'); css('rates');
  const c = id ? cards(store.db).find(x => x.id === id) : null, F = flow(c ? `Change ${c.name}` : 'New rate card', { keeps: true });
  const box = (key, label, attrs = {}) => { const i = h('input', { id: 'org-rate-' + key, ...attrs }); return [i, h('div', { class: 'field' }, h('label', { for: 'org-rate-' + key }, label), i)]; };
  const [name, nameF] = box('name', 'Its name', { type: 'text', maxLength: RATES.name, value: c ? c.name : '', autocomplete: 'off' });
  const [cur, curF] = box('cur', 'Currency', { type: 'text', maxLength: 20, value: c ? c.currency || '' : (store.db.profile && store.db.profile.currency) || '', autocomplete: 'off' });
  const [tax, taxF] = box('tax', 'Tax rate (%)', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: c && amount(c.tax) != null ? amount(c.tax) : '' });
  const [taxL, taxLF] = box('taxl', 'Tax name', { type: 'text', maxLength: 40, value: c ? c.taxLabel || '' : '', placeholder: 'VAT, GST, Sales tax…' });
  const [clients, clientsF] = box('clients', 'For these clients', { type: 'text', value: c ? (c.clients || []).join(', ') : '', placeholder: 'Names as on bookings, with commas', 'aria-describedby': 'org-rate-clients-hint' });
  const def = h('input', { type: 'checkbox', id: 'org-rate-def', checked: c ? c === defaultCard(store.db) : !defaultCard(store.db) });
  const gear = T.can('gear') && Array.isArray(store.db.gear) ? store.db.gear.filter(g => g && g.id) : [];
  const rows = (c && Array.isArray(c.rows) ? c.rows : []).map(r => ({ ...r })), list = h('div', { class: 'org-rate-edit' });
  const drawRows = () => list.replaceChildren(...rows.map((r, i) => {
    const n = i + 1, pre = `org-rate-r${n}-`;
    const what = h('select', { id: pre + 'what', onchange: e => { r.what = e.target.value; if (r.what === 'gear' && !gear.some(g => g.id === r.ref)) r.ref = gear[0] ? gear[0].id : ''; drawRows(); } }, RATES.what.filter(w => w !== 'gear' || gear.length || r.what === 'gear').map(w => h('option', { value: w, selected: r.what === w }, WHAT_WORDS[w])));
    const ref = r.what === 'gear' ? h('select', { id: pre + 'ref', onchange: e => { r.ref = e.target.value; } }, [...gear.map(g => h('option', { value: g.id, selected: r.ref === g.id }, g.name || 'An item')), ...(gear.some(g => g.id === r.ref) ? [] : [h('option', { value: r.ref, selected: true }, 'An item you cannot see')])])
      : h('input', { id: pre + 'ref', type: 'text', value: r.ref || '', maxLength: 128, autocomplete: 'off', oninput: e => { r.ref = e.target.value; } });
    return h('fieldset', { class: 'org-rate-row' }, h('legend', null, `Rate ${n}`),
      h('div', { class: 'grid2' }, h('div', { class: 'field' }, h('label', { for: pre + 'what' }, 'Prices'), what), h('div', { class: 'field' }, h('label', { for: pre + 'ref' }, r.what === 'role' ? 'Role' : r.what === 'cat' ? 'Category' : 'Item'), ref)),
      h('div', { class: 'org-rate-units' }, RATES.units.map(u => h('div', { class: 'field' }, h('label', { for: pre + u }, UNIT_WORDS[u]), h('input', { id: pre + u, type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: amount(r[u]) ?? '', oninput: e => { r[u] = e.target.value === '' ? '' : Number(e.target.value); } })))),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Remove rate ${n}`, onclick: () => { rows.splice(i, 1); drawRows(); } }, 'Remove')));
  }));
  drawRows();
  const paste = h('textarea', { rows: 4, 'aria-label': 'Rates to paste', 'aria-describedby': 'org-rate-paste-hint' });
  const addPasted = async () => {
    try {
      const { readTableText } = await import('../table-read.js'), t = await readTableText(paste.value), got = rowsFromTable(t.sheets[0].rows, gear).slice(0, RATES.rows - rows.length);
      if (!got.length) return toast('No rates were found in what is pasted: each row needs a name and at least one amount.');
      rows.push(...got); drawRows(); paste.value = ''; toast(plural(got.length, 'rate') + ' added. Check them, then Save.');
    } catch (e) { toast((e && e.message) || 'Those rows could not be read.'); }
  };
  F.step(c ? `Change ${c.name}` : 'New rate card',
    nameF, h('div', { class: 'grid2' }, curF, taxF), taxLF, clientsF, h('p', { class: 'muted small', id: 'org-rate-clients-hint' }, 'Bookings for these clients are priced by this card. Leave it empty for a card used by name only, or as the default.'),
    h('label', { class: 'check', for: 'org-rate-def' }, def, h('span', null, 'The team’s default card')),
    h('h3', null, 'Rates'), list,
    h('details', { class: 'org-rate-paste' }, h('summary', null, 'Paste rates from a spreadsheet'),
      h('p', { class: 'muted small', id: 'org-rate-paste-hint' }, 'One row each: the role, item or category, then the day, half day, hour, overtime and kit fee rates (as many as you have). Copy the rows in your spreadsheet and paste them here.'),
      paste, h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-rate-paste': '', onclick: addPasted }, 'Add these rates'))),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-rate-add': '', onclick: () => { if (rows.length >= RATES.rows) return; rows.push({ id: newId(), what: 'role', ref: '' }); drawRows(); const f = list.querySelector(`#org-rate-r${rows.length}-ref`); if (f) f.focus(); } }, '+ Add a rate')),
    h('div', { class: 'actions' },
      act(F, 'Save', async () => {
        const nm = name.value.trim(); if (!nm) { name.focus(); throw said('Give the card a name.'); }
        if (cards(store.db).some(k => k.id !== (c && c.id) && k.name.trim().toLowerCase() === nm.toLowerCase())) { name.focus(); throw said('Another card has that name.'); }
        const keep = rows.filter(r => String(r.ref || '').trim() && RATES.units.some(u => amount(r[u]) != null)).map(r => ({ id: r.id || newId(), what: r.what, ref: String(r.ref).trim(), ...Object.fromEntries(RATES.units.filter(u => amount(r[u]) != null).map(u => [u, amount(r[u])])) }));
        save(T, { ...(c || {}), id: c ? c.id : newId(), name: nm, currency: cur.value.trim(), tax: tax.value === '' ? '' : Number(tax.value), taxLabel: taxL.value.trim(), clients: [...new Set(clients.value.split(',').map(s => s.trim()).filter(Boolean))].slice(0, RATES.clients), rows: keep }, def.checked);
        toast(c ? `${nm} is changed.` : `${nm} is made.`); F.close();
      }),
      c ? act(F, 'Delete', async () => { if (!confirm(`Delete ${c.name}? Lines already on quotes and invoices keep their figures.`)) return; store.update(d => { d.rateCards = (d.rateCards || []).filter(k => k.id !== c.id); }); toast(`${c.name} is deleted.`); F.close(); }, 'btn ghost danger') : null));
  return F;
}

// Writes a card into the team's database (the space seals and sends it). `isDef`: it becomes the default (the others'
// marks are taken off); unticked on the card that was the default, the team has none until another is marked.
export function save(T, card, isDef) {
  const t = Date.now();
  store.update(d => {
    const list = Array.isArray(d.rateCards) ? d.rateCards : (d.rateCards = []);
    if (isDef) for (const k of list) if (k.id !== card.id && (k.isDefault === true || k.isDefault === 1)) { k.isDefault = false; k.updatedAt = t; }
    const was = list.find(k => k.id === card.id), wasDef = !!was && (was.isDefault === true || was.isDefault === 1);
    const next = { ...card, isDefault: !!isDef, ...(isDef && !wasDef ? { defAt: t } : {}), by: T.me.mid, updatedAt: t };
    if (was) Object.assign(was, next); else list.push(next);
  });
}
