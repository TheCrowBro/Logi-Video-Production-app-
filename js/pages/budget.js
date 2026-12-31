// Budget: what you earn, what you spend and what you keep, for a freelancer. Earnings are the payments received on
// your invoices; spending is each job's actual costs plus the business costs and mileage typed here; the tax to set
// aside is your own rate on the profit (a planning estimate, never advice). Gear to save for, regular and yearly
// costs, spending limits per category, the most and least profitable jobs, the year in review and a spreadsheet for
// the accountant. The sums are in js/budget-calc.js.
// The whole section comes with a Vdex licence, and works during the free trial (store.budgetAllowed: the rule the
// links and the teleprompter follow). Without one it says what it does and offers the licence, never a blank page.
// Fetched and parsed only when the section is first opened (js/app.js), with its own stylesheet. Nothing here goes
// online. Receipt photos are shrunk and kept on this device only (IndexedDB, with the rest of Vdex's own storage,
// erased with it): never synced, backed up or sent; the cost itself says that it has one.
import { icon } from '../icons.js';
import { h, sheet, toast, fmtShort, announce } from '../util.js';
import * as U from '../util.js';
import * as store from '../store.js';
import { db, update, upsert, remove, subscribe } from '../store.js';
import { openForm } from '../form.js';
import { fmtMoney, openMoney } from '../money.js';
import { saveOrShare, csvCell, csvText } from '../backup.js';
import * as C from '../budget-calc.js';

// The section's stylesheet, in before the first drawing (a slow or missing one does not hold the section up).
await new Promise(res => {
  if (document.querySelector('link[data-css="budget"]')) return res();
  const l = h('link', { rel: 'stylesheet', href: new URL('./budget.css', import.meta.url).href, 'data-css': 'budget', onload: res, onerror: res });
  document.head.append(l); setTimeout(res, 2500);
});

const holdDel = (el, ...a) => (U.holdDelete ? U.holdDelete(el, ...a) : el);
// Names newer than the start-up files of a page still running an older build (tools/compat-any.mjs): each behind a
// test of its own. Without More, its tools are plain buttons; without budgetAllowed, the rule it follows (links').
const moreButton = (items, o) => (U.moreButton ? U.moreButton(items, o) : h('div', { class: 'actions' }, items.map(i => h('button', { class: 'btn ghost small', type: 'button', onclick: i.onclick }, i.label))));
const allowed = () => (store.budgetAllowed ? store.budgetAllowed() : store.linksAllowed());
const S = { period: 'month', year: null, open: new Set(['left']), root: null, allowed: null };
const f = () => C.settingsOf(db);
const m = n => fmtMoney(n);
const monthName = ym => { const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1); return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }); };
const stat = (v, l, cls = '') => h('div', { class: 'stat ' + cls }, h('b', null, v), h('span', null, l));
const ICO = { left: 'sum', months: 'trend', costs: 'receipt', cats: 'folder', regular: 'repeat', gear: 'target', miles: 'car', jobs: 'trophy', review: 'bookings' };
const twirl = (key, name, sub, body) => h('details', { class: 'twirl bu-twirl', id: 'bu-' + key, open: S.open.has(key), ontoggle: e => { if (!e.target.isConnected) return; if (e.target.open) S.open.add(key); else S.open.delete(key); } },
  h('summary', null, h('span', { class: 'twirl-ico', 'aria-hidden': 'true' }, icon(ICO[key], 'key')), h('span', null, h('span', { class: 'twirl-name' }, name), sub && h('span', { class: 'twirl-sub' }, sub))), h('div', { class: 'twirl-body stack' }, body));

/* ------------------------------------------------ receipts ------------------------------------------------ */
// A photo of a receipt, shrunk to at most 1600 pixels on its long side as a JPEG, kept under the cost's id in Vdex's
// own storage on this device (the same IndexedDB that Erase all data and the lock's wipe delete).
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('logi', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const kv = async (mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => { d.close(); res(q && q.result); }; t.onerror = () => { d.close(); rej(t.error); }; }); };
export const receiptKey = id => 'receipt:' + id;
export const getReceipt = id => kv('readonly', s => s.get(receiptKey(id))).catch(() => null);
const putReceipt = (id, blob) => kv('readwrite', s => s.put(blob, receiptKey(id)));
const dropReceipt = id => kv('readwrite', s => s.delete(receiptKey(id))).catch(() => {});
// A cost deleted on another device arrives as a deletion mark: its photo here goes too, once per start of the section.
let swept = false;
export async function sweepReceipts(again = false) {
  if (swept && !again) return; swept = true;
  const keys = await kv('readonly', st => st.getAllKeys()).catch(() => []);
  for (const k of keys || []) if (typeof k === 'string' && k.startsWith('receipt:') && db.deleted[k.slice(8)]) await dropReceipt(k.slice(8));
}
export const MAX_SIDE = 1600;
export async function shrink(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('That is not a photo');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('The photo could not be read')); i.src = url; });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
    return await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('The photo could not be shrunk'))), 'image/jpeg', 0.72));
  } finally { URL.revokeObjectURL(url); }
}
function showReceipt(c) {
  getReceipt(c.id).then(blob => {
    if (!blob) return toast(c.receipt ? 'The photo of this receipt is on the device it was added on.' : 'No receipt photo');
    const url = URL.createObjectURL(blob);
    sheet('Receipt', h('div', { class: 'stack' }, h('img', { class: 'bu-receipt', src: url, alt: `Receipt: ${[c.supplier, m(C.costAmount(c)), c.date && fmtShort(c.date)].filter(Boolean).join(', ')}` }), h('p', { class: 'small muted' }, 'Kept on this device only.')), { onClose: () => URL.revokeObjectURL(url) });
  });
}

/* ------------------------------------------------ forms ------------------------------------------------ */
const suppliersKnown = () => [...new Set(db.costs.map(c => c.supplier).filter(Boolean))].sort();
function editCost(c = null) {
  const id = (c && c.id) || U.uid(), F = f(), pick = { blob: null, drop: false };
  const photoTool = () => {
    const note = h('p', { class: 'small muted bu-photo-note', role: 'status' }, c && c.receipt ? 'This cost has a receipt photo.' : 'No receipt photo yet.');
    const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'bu-file', 'aria-label': 'Receipt photo', onchange: async () => {
      const file = input.files && input.files[0]; if (!file) return;
      try { pick.blob = await shrink(file); pick.drop = false; note.textContent = `Photo ready (${Math.max(1, Math.round(pick.blob.size / 1024))} KB). It is kept on this device only.`; } catch (e) { note.textContent = e.message; }
    } });
    return h('div', { class: 'bu-photo' }, h('label', { class: 'btn ghost small' }, icon('camera'), ' Receipt photo', input),
      c && c.receipt && h('button', { type: 'button', class: 'btn ghost small', onclick: () => { pick.drop = true; pick.blob = null; note.textContent = 'The photo goes when you save.'; } }, 'Remove photo'), note);
  };
  // (the category box comes after this one, so the form is listened to as a whole)
  const autoCat = form => { form.addEventListener('change', e => { const who = e.target, cat = form.querySelector('[data-key="cat"]'); if (!who.matches('[data-key="supplier"]') || !cat) return; const k = C.supplierCat(F, who.value); if (k && cat.value !== k) { cat.value = k; announce(`Category: ${k}, as before for ${who.value.trim()}`); } }); return null; };
  openForm({
    title: c ? 'Edit cost' : 'Add a cost',
    values: c || { date: C.today(), cat: 'Other' },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'amount', label: `Amount (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', required: true },
      { key: 'supplier', label: 'Paid to', list: suppliersKnown(), placeholder: 'Shop, service or person', hint: 'Vdex remembers the category you choose for each one.', tool: autoCat },
      { key: 'cat', label: 'Category', type: 'select', options: C.CATS },
      { key: 'note', label: 'What it was', placeholder: 'e.g. SD cards, editing software, train to the shoot', tool: photoTool },
    ],
    onSave: async v => {
      const has = pick.blob ? true : pick.drop ? false : !!(c && c.receipt);
      if (pick.blob) { try { await putReceipt(id, pick.blob); } catch { toast('The receipt photo could not be kept: the device’s storage may be full.'); } } else if (pick.drop) await dropReceipt(id);
      update(d => {
        const rec = { ...v, id, kind: 'cost', amount: Number(v.amount) || 0, receipt: has, updatedAt: Date.now() };
        const i = d.costs.findIndex(x => x.id === id); if (i >= 0) d.costs[i] = rec; else d.costs.push(rec);
        const who = String(v.supplier || '').trim().toLowerCase();
        if (who) { const fin = C.settingsOf(d); if (fin.suppliers[who] !== v.cat) d.finance = { ...(d.finance || {}), suppliers: { ...fin.suppliers, [who]: v.cat }, updatedAt: Date.now() }; }
      });
    },
    onDelete: c ? () => { dropReceipt(id); remove('costs', id); } : null,
  });
}
function editMile(c = null) {
  const F = f();
  openForm({
    title: c ? 'Edit journey' : 'Log a journey',
    values: c || { date: C.today(), unit: F.mileUnit, rate: F.mileRate },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'from', label: 'From', placeholder: 'e.g. Home' },
      { key: 'to', label: 'To', placeholder: 'e.g. The venue' },
      { key: 'distance', label: 'Distance', type: 'number', min: 0, step: 'any', required: true, hint: 'There and back, if you drove both ways.' },
      { key: 'unit', label: 'In', type: 'select', options: [['mile', 'miles'], ['km', 'kilometres']] },
      { key: 'rate', label: `Rate per mile or km (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', hint: 'Your own rate. Budget settings keep the one you use most.' },
      { key: 'note', label: 'What it was for' },
    ],
    onSave: v => upsert('costs', { ...(c || {}), ...v, kind: 'mile', id: (c && c.id) || U.uid(), distance: Number(v.distance) || 0, rate: v.rate === '' ? '' : Number(v.rate) }),
    onDelete: c ? () => remove('costs', c.id) : null,
  });
}
function editRegular(r = null) {
  openForm({
    title: r ? 'Edit regular cost' : 'Add a regular cost',
    values: r || { every: 'month', cat: 'Software & subscriptions', next: C.today() },
    fields: [
      { key: 'name', label: 'What it is', required: true, placeholder: 'e.g. Editing software, cloud storage, lens service' },
      { key: 'amount', label: `Amount each time (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', required: true },
      { key: 'every', label: 'How often', type: 'select', options: C.EVERY.map(([k, l]) => [k, l]) },
      { key: 'next', label: 'Next due', type: 'date' },
      { key: 'cat', label: 'Category', type: 'select', options: C.CATS },
      { key: 'supplier', label: 'Paid to' },
    ],
    onSave: v => update(d => {
      const id = (r && r.id) || U.uid(), i = d.regulars.findIndex(x => x.id === id), old = i >= 0 ? d.regulars[i] : null;
      const rec = { ...(old || {}), ...v, id, amount: Number(v.amount) || 0, updatedAt: Date.now() };
      if (!old || old.next !== v.next) { if (/^\d{4}-\d{2}-\d{2}$/.test(v.next || '')) rec.day = Number(v.next.slice(8, 10)); else delete rec.day; } // the day of the month it is due
      if (old && Number(old.amount) !== rec.amount) rec.was = Number(old.amount) || 0; // the price before: a rise is a gentle warning
      if (i >= 0) d.regulars[i] = rec; else d.regulars.push(rec);
    }),
    onDelete: r ? () => remove('regulars', r.id) : null,
  });
}
// Paid it: the payment is added to the costs and the next round begins (an insurance policy's renewal moves on a year).
function paidIt(row) {
  openForm({
    title: `Paid: ${row.name}`,
    values: { amount: row.amount, date: C.today() },
    fields: [{ key: 'amount', label: `Amount paid (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', required: true, hint: 'If the price changed, type what you paid: Vdex remembers it for next time.' }, { key: 'date', label: 'Paid on', type: 'date', required: true }],
    saveLabel: 'Paid it',
    onSave: v => update(d => {
      const amount = Number(v.amount) || 0, n = Date.now(), months = C.everyMonths(row.every);
      d.costs.push({ id: U.uid(), kind: 'cost', date: v.date, amount, cat: row.cat, supplier: row.supplier, note: row.name, regularId: row.id, updatedAt: n });
      if (row.policy) { const p = d.insurance.find(x => x.id === row.policy.id); if (p) { p.renewal = C.addMonths(p.renewal || v.date, 12); p.updatedAt = n; } return; }
      const r = d.regulars.find(x => x.id === row.id); if (!r) return;
      if (amount !== Number(r.amount)) { r.was = Number(r.amount) || 0; r.amount = amount; }
      Object.assign(r, C.nextRound(r, months, v.date)); r.paidAt = v.date; r.updatedAt = n;
    }),
  });
}
function editPlan(p = null) {
  openForm({
    title: p ? 'Edit gear plan' : 'Gear to save for',
    values: p || { priority: 'Medium' },
    fields: [
      { key: 'name', label: 'What you want', required: true, placeholder: 'e.g. A second camera body' },
      { key: 'price', label: `Price (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', required: true },
      { key: 'priority', label: 'Priority', type: 'select', options: C.PRIORITY },
      { key: 'by', label: 'Buy by', type: 'date', hint: 'Vdex spreads what is left to save over the months until then.' },
      { key: 'monthly', label: 'Or save this much a month', type: 'number', min: 0, step: 'any', hint: 'Leave blank to let the buy-by date decide.' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSave: v => upsert('gearPlans', { ...(p || {}), ...v, price: Number(v.price) || 0, saved: Number(p && p.saved) || 0 }),
    onDelete: p ? () => remove('gearPlans', p.id) : null,
  });
}
function addSavings(p) {
  openForm({
    title: `Add savings: ${p.name}`, values: {}, saveLabel: 'Add',
    fields: [{ key: 'amount', label: `Amount put aside (${db.profile.currency || '$'})`, type: 'number', min: 0.01, step: 'any', required: true, hint: `${m(p.saved || 0)} saved of ${m(p.price)}.` }],
    onSave: v => update(d => { const x = d.gearPlans.find(y => y.id === p.id); if (x) { x.saved = Math.round(((Number(x.saved) || 0) + Number(v.amount)) * 100) / 100; x.updatedAt = Date.now(); } }),
  });
}
// Bought it: the item goes into Equipment with the price and the day, and (unless told not to) into this year's costs.
function boughtIt(p) {
  openForm({
    title: `Bought: ${p.name}`, values: { price: p.price, date: C.today(), cost: 'yes' }, saveLabel: 'Bought it',
    fields: [
      { key: 'price', label: `Price paid (${db.profile.currency || '$'})`, type: 'number', min: 0, step: 'any', required: true },
      { key: 'date', label: 'Bought on', type: 'date', required: true },
      { key: 'cost', label: 'Count it as a cost', type: 'select', options: [['yes', 'Yes, add it to my costs'], ['no', 'No']] },
    ],
    onSave: v => {
      const gearId = U.uid(), n = Date.now();
      update(d => {
        d.gear.push({ id: gearId, name: p.name, qty: 1, value: Number(v.price) || 0, purchased: v.date, notes: p.notes || '', updatedAt: n });
        if (v.cost === 'yes') d.costs.push({ id: U.uid(), kind: 'cost', date: v.date, amount: Number(v.price) || 0, cat: 'Gear', note: p.name, updatedAt: n });
        const x = d.gearPlans.find(y => y.id === p.id); if (x) { x.boughtAt = v.date; x.gearId = gearId; x.updatedAt = n; }
      });
      toast(`${p.name} added to Equipment`);
    },
  });
}
function openSettings() {
  const F = f();
  const months = C.MONTHS.map((name, i) => [String(i + 1), name]);
  const onOff = [['on', 'On'], ['off', 'Off']];
  openForm({
    title: 'Budget settings',
    values: { ...F, yearStart: String(F.yearStart), warnLimits: F.warnLimits === false ? 'off' : 'on', warnRises: F.warnRises === false ? 'off' : 'on', ...Object.fromEntries(C.CATS.map(c => ['limit:' + c, F.limits[c] ?? ''])) },
    fields: [
      { key: 'taxRate', label: 'Your tax rate (%)', type: 'number', min: 0, step: 'any', hint: `The share of your profit to set aside for income tax. Ask your accountant or tax office what yours is: Vdex never works it out. ${C.NOT_ADVICE}` },
      { key: 'taxName2', label: 'A second rate, if you have one', placeholder: 'e.g. National Insurance, self-employment tax' },
      { key: 'taxRate2', label: 'Its rate (%)', type: 'number', min: 0, step: 'any' },
      { key: 'yearStart', label: 'Your tax year starts in', type: 'select', options: months, hint: 'January for a calendar year; April in the UK, July in Australia.' },
      { key: 'mileRate', label: `Mileage rate (${db.profile.currency || '$'} per mile or km)`, type: 'number', min: 0, step: 'any' },
      { key: 'mileUnit', label: 'Distances in', type: 'select', options: [['mile', 'miles'], ['km', 'kilometres']] },
      ...C.CATS.map(c => ({ key: 'limit:' + c, label: `Monthly limit: ${c}`, type: 'number', min: 0, step: 'any' })),
      { key: 'warnLimits', label: 'Warn at 80% of a limit', type: 'select', options: onOff },
      { key: 'warnRises', label: 'Warn when a regular cost goes up', type: 'select', options: onOff },
    ],
    onSave: v => update(d => {
      const limits = Object.fromEntries(C.CATS.map(c => [c, v['limit:' + c]]).filter(([, x]) => x !== '' && Number(x) > 0).map(([c, x]) => [c, Number(x)]));
      d.finance = { ...(d.finance || {}), taxRate: v.taxRate, taxName2: v.taxName2, taxRate2: v.taxRate2, yearStart: Number(v.yearStart) || 1, mileRate: v.mileRate, mileUnit: v.mileUnit, limits, warnLimits: v.warnLimits !== 'off', warnRises: v.warnRises !== 'off', updatedAt: Date.now() };
    }),
  });
}
const openBookingMoney = async b => { await window.logiGo('bookings'); const p = await import('./bookings.js'); p.openBooking(b.id, { view: 'money', kind: b.invoice ? 'invoice' : 'quote' }); };
function exportYear(y) {
  if (!store.requirePaid('export')) return; // spreadsheets come with a licence, as every other one does
  saveOrShare(C.yearCsv(db, y, { cell: csvCell, text: csvText }), `vdex-year-${C.yearName(y, f()).replace(/[^0-9-]+/g, '-')}.csv`, 'text/csv').then(ok => ok && toast('Year exported'));
}

/* ------------------------------------------------ the page ------------------------------------------------ */
// Without the licence: what the section does, and the way to a licence. Not a dead end: Get a licence opens the
// offer (Buy, Enter licence code or Sign in, as the device has them), and the Money overview stays under Bookings.
function locked(root) {
  const missing = store.licenceMissing();
  root.append(h('div', { class: 'bu-locked stack' },
    h('div', { class: 'page-head' }, h('h1', null, 'Budget')),
    h('div', { class: 'card stack' },
      h('p', null, h('strong', null, missing ? 'Budget comes back once Vdex can check its licence.' : 'Budget comes with a Vdex licence.')),
      h('p', { class: 'small' }, 'See what you earn, what you spend and what you keep: payments received, every job’s costs and your business costs, the tax to set aside at your own rate, gear to save for, regular costs, mileage and receipts, your most profitable jobs, and a year in review with a spreadsheet for your accountant.'),
      missing ? h('p', { class: 'small muted' }, 'Check the internet connection.') : h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => store.requireLicence('budget') }, 'Get a licence')),
      h('p', { class: 'small muted' }, 'Your quotes, invoices and the Money overview (Bookings → More → Money) keep working without it.'))));
}
const allowedNow = () => (allowed() ? 'yes' : store.licenceMissing() ? 'missing' : 'no');
// The licence decides what the page shows: drawn again when that changes (a sign-in, the trial's end, the check
// arriving a moment after the start).
subscribe(reason => { if (reason !== 'licence' || !S.root) return; if (!S.root.isConnected) { S.root = null; return; } if (allowedNow() !== S.allowed) redraw(); });
// Opens a fold (and, for a cost, all of them: a cost from another month is listed under All time) before the
// search shows something in it.
export const addNew = () => { if (allowed()) editCost(); }; // (js/favs.js; without a licence the page says what it needs)
export const showFold = (key, all = false) => { S.open.add(key); if (all) S.period = 'all'; };
const redraw = () => { const r = S.root; if (!r || !r.isConnected) return; r.replaceChildren(); budget.render(r); };

export const budget = {
  id: 'budget', label: 'Budget',
  render(root) {
    S.root = root; S.allowed = allowedNow();
    if (S.allowed !== 'yes') { locked(root); store.licenceKnown().then(() => { if (allowedNow() !== S.allowed) redraw(); }); return; }
    sweepReceipts();
    const F = f(), now = C.today(), years = C.yearsWithData(db, F, now);
    if (S.year == null || !years.includes(S.year)) S.year = C.taxYearOf(now, F);
    const span = S.period === 'month' ? C.monthSpan(now) : S.period === 'year' ? C.yearSpan(S.year, F) : null;
    const t = C.totals(db, span, F), o = C.owed(db, now), left = C.leftOver(db, now, F), warns = C.warnings(db, now, F);
    const pct = C.taxPct(F), periodName = S.period === 'month' ? 'this month' : S.period === 'year' ? `tax year ${C.yearName(S.year, F)}` : 'all time';
    const seg = h('div', { class: 'seg bu-period', role: 'group', 'aria-label': 'Period' }, [['month', 'This month'], ['year', 'Year'], ['all', 'All time']].map(([k, l]) => h('button', { type: 'button', class: S.period === k ? 'on' : '', 'aria-pressed': String(S.period === k), onclick: () => { S.period = k; redraw(); } }, l)));
    const yearPick = S.period === 'year' && h('label', { class: 'bu-year' }, h('span', null, 'Tax year '), h('select', { 'aria-label': 'Tax year', onchange: e => { S.year = Number(e.target.value); redraw(); } }, years.map(y => h('option', { value: y, selected: y === S.year }, C.yearName(y, F)))));
    root.append(h('div', { class: 'bu-page' },
      h('div', { class: 'page-head' }, h('h1', null, 'Budget'),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => editCost() }, '+ Cost'),
          moreButton([
            { ico: icon('car', 'key'), label: 'Log a journey', sub: 'Mileage at your rate', onclick: () => editMile() },
            { ico: icon('repeat', 'key'), label: 'Add a regular cost', sub: 'Subscriptions, servicing', onclick: () => editRegular() },
            { ico: icon('target', 'key'), label: 'Gear to save for', sub: 'A wish list with a plan', onclick: () => editPlan() },
            { ico: icon('money', 'key'), label: 'Money overview', sub: 'Quotes and invoices', onclick: () => openMoney(openBookingMoney) },
            { ico: icon('settings', 'key'), label: 'Budget settings', sub: 'Tax rate, tax year, limits', onclick: openSettings },
          ], { name: 'More for the budget' }))),
      h('div', { class: 'bu-when' }, seg, yearPick),
      h('div', { class: 'stats bu-stats' }, stat(m(t.earned), `earned ${periodName}`), stat(m(t.costs), 'costs'), stat(m(t.profit), 'profit', t.profit < 0 ? 'bad' : ''), stat(m(t.tax), `set aside for tax${pct ? ` (${C.taxWords(F)})` : ''}`), stat(m(t.takeHome), 'take-home')),
      h('p', { class: 'small muted bu-note' }, `Earned is what clients paid, before the tax you charged them${t.clientTax > 0 ? ` (${m(t.clientTax)} of VAT or sales tax, which is not yours, is left out)` : ''}. ${pct ? `Tax is ${C.taxWords(F)} of the profit.` : 'Set your tax rate in Budget settings to see what to put aside.'} ${C.NOT_ADVICE}`),
      h('div', { class: 'stats bu-owed' }, stat(m(o.unpaid), 'invoiced, unpaid'), stat(m(o.overdue), 'overdue', o.overdue ? 'bad' : ''), stat(m(o.quoted), 'quoted, awaiting')),
      ...warns.map(w => h('div', { class: 'warn bu-warn', role: 'note' },
        icon('warn'), w.kind === 'limit' ? ` ${w.cat}: ${m(w.spent)} of your ${m(w.limit)} limit this month (${w.pct}%)${w.over ? ', over the limit' : ''}.` : ` ${w.name} went up from ${m(w.was)} to ${m(w.now)}.`,
        w.kind === 'rise' && h('button', { class: 'btn ghost small', type: 'button', onclick: () => update(d => { const r = d.regulars.find(x => x.id === w.regular.id); if (r) { r.seenRise = Number(r.amount); r.updatedAt = Date.now(); } }) }, 'OK'),
      // a limit warning is put away for the rest of the month, and comes back if the category goes over its limit
      w.kind === 'limit' && h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `OK: ${w.cat}, put away for this month`, onclick: () => update(d => { const fin = C.settingsOf(d); d.finance = { ...(d.finance || {}), seenLimits: { ...(fin.seenLimits || {}), [w.cat]: C.limitMark(now, w.over) }, updatedAt: Date.now() }; }) }, 'OK'))),
      twirl('left', 'Left over this month', m(left.left), leftBlock(left, F)),
      twirl('months', 'Profit by month', `Tax year ${C.yearName(S.year, F)}`, monthsBlock(S.year, F)),
      twirl('costs', 'Costs', `${t.costsList.filter(c => c.kind === 'cost').length} ${periodName}`, costsBlock(t, F)), // the costs it lists (journeys are under Mileage; job costs are one line)
      twirl('cats', 'Spending categories', 'This month, against your limits', catsBlock(F, now)),
      twirl('regular', 'Regular and yearly costs', `${m(C.regularMonthly(db))} a month to set aside`, regularBlock()),
      twirl('gear', 'Gear to save for', `${m(C.gearSaving(db, now))} a month`, gearBlock(F, now)),
      twirl('miles', 'Mileage', `${db.costs.filter(c => c.kind === 'mile').length} journeys`, milesBlock()),
      twirl('jobs', 'Most and least profitable jobs', periodName, jobsBlock(span)),
      twirl('review', 'Year in review', `Tax year ${C.yearName(S.year, F)}`, reviewBlock(S.year, F))));
  },
};

function leftBlock(l, F) {
  const row = (label, v, sign = '−') => h('div', { class: 'bu-row' }, h('span', null, label), h('b', null, `${sign} ${m(v)}`));
  return [h('div', { class: 'bu-sum' }, row('Earned', l.earned, ''), row('Costs', l.costs), row(`Set aside for tax${C.taxPct(F) ? ` (${C.taxWords(F)})` : ''}`, l.tax), row('Saving for gear', l.gear),
    h('div', { class: 'bu-row bu-total' + (l.left < 0 ? ' bad' : '') }, h('span', null, 'Left over'), h('b', null, m(l.left)))),
  h('p', { class: 'small muted' }, `Regular and yearly costs to put aside: ${m(C.regularMonthly(db))} a month. ${C.NOT_ADVICE}`)];
}
// The chart: a bar for each month's earnings and costs, drawn for the eye only; every figure is in the words beside it.
function monthsBlock(y, F) {
  const rows = C.byMonth(db, y, F), top = Math.max(1, ...rows.map(r => Math.max(r.earned, r.costs)));
  if (!rows.some(r => r.earned || r.costs)) return h('p', { class: 'muted small' }, 'Nothing earned or spent in this tax year yet.');
  // The year's figures are the year's own (its set-aside on the year's profit, as the Year in review, the stats and the
  // spreadsheet have it), not the months added up: a month's loss lowers the year's tax, never a month's.
  const year = C.totals(db, C.yearSpan(y, F), F), apart = rows.reduce((s, r) => s + r.tax, 0) !== year.tax;
  return [h('ul', { class: 'bu-chart', 'aria-label': `Profit by month, tax year ${C.yearName(y, F)}` }, rows.map(r => h('li', { class: 'bu-month' },
    h('span', { class: 'bu-mname' }, monthName(r.month)),
    h('span', { class: 'bu-bars', 'aria-hidden': 'true' }, h('span', { class: 'bu-bar in', style: `width:${Math.round(r.earned / top * 100)}%` }), h('span', { class: 'bu-bar out', style: `width:${Math.round(r.costs / top * 100)}%` })),
    h('span', { class: 'bu-mfig small' }, `${m(r.earned)} earned · ${m(r.costs)} costs · ${m(r.tax)} tax · ${m(r.takeHome)} take-home`)))),
  h('p', { class: 'small bu-legend' }, h('span', { class: 'bu-key in', 'aria-hidden': 'true' }), ' earned ', h('span', { class: 'bu-key out', 'aria-hidden': 'true' }), ' costs'),
  h('p', { class: 'small' }, `The year: ${m(year.earned)} earned, ${m(year.costs)} costs, ${m(year.tax)} set aside for tax, ${m(year.takeHome)} take-home.`),
  h('p', { class: 'small muted' }, `Each month’s tax and take-home are worked out month by month, on that month’s profit${apart ? ', so they do not add up to the year’s: the year’s set-aside is on the whole year’s profit' : ''}.`)];
}
function costsBlock(t) {
  const own = t.costsList.filter(c => c.kind === 'cost'), jobs = t.costsList.filter(c => c.kind === 'job');
  const card = x => { const c = db.costs.find(y => y.id === x.id); if (!c) return null;
    return holdDel(h('div', { class: 'card bu-cost', 'data-id': c.id }, h('div', { class: 'card-row' },
      h('button', { class: 'bu-tap grow', type: 'button', onclick: () => editCost(c), 'aria-label': `Edit cost: ${[c.supplier || c.note || x.cat, m(x.amount), fmtShort(c.date)].join(', ')}` },
        h('strong', null, c.supplier || c.note || x.cat), h('span', { class: 'muted small' }, [fmtShort(c.date), x.cat, c.supplier && c.note].filter(Boolean).join(' · '))),
      c.receipt && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Show the receipt photo', onclick: () => showReceipt(c) }, icon('receipt')),
      h('b', { class: 'bu-amt' }, m(x.amount)))), 'cost', [c.supplier || c.note, m(x.amount)].filter(Boolean).join(' · '), () => { dropReceipt(c.id); remove('costs', c.id); }); };
  return [
    own.length ? h('div', { class: 'list' }, own.slice().reverse().map(card)) : h('p', { class: 'muted small' }, 'Business costs not tied to a job go here: insurance, software, gear, travel. Tap + Cost to add one.'),
    jobs.length > 0 && h('p', { class: 'small' }, `Job costs from your bookings’ budgets: ${m(jobs.reduce((s, c) => s + c.amount, 0))} across ${new Set(jobs.map(c => c.bookingId)).size} booking${new Set(jobs.map(c => c.bookingId)).size === 1 ? '' : 's'} (the actual costs entered on each).`),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editCost() }, '+ Add a cost'))];
}
function catsBlock(F, now) {
  const cats = C.categories(db, now, F);
  return [h('ul', { class: 'bu-cats' }, cats.map(c => h('li', { class: 'bu-cat' + (c.limit && c.spent > c.limit ? ' bad' : '') },
    h('span', null, c.cat), h('b', null, c.limit ? `${m(c.spent)} of ${m(c.limit)}` : m(c.spent)),
    c.limit > 0 && h('span', { class: 'bu-meter', role: 'meter', 'aria-label': `${c.cat}: ${c.pct}% of the limit`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, c.pct)) }, h('span', { style: `width:${Math.min(100, c.pct)}%` }))))),
  h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: openSettings }, 'Set monthly limits'))];
}
function regularBlock() {
  const rows = C.regularsOf(db);
  const card = r => h('div', { class: 'card bu-regular', 'data-id': r.id },
    h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, r.name), h('div', { class: 'muted small' }, [`${m(r.amount)} ${C.everyOf(r.every)[1].toLowerCase()}`, r.next && `next ${fmtShort(r.next)}`, `${m(r.monthly)} a month`].filter(Boolean).join(' · ')))),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => paidIt(r) }, 'Paid it'),
        r.policy ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => window.logiGo('insurance') }, 'Policy') : h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Edit ${r.name}`, onclick: () => editRegular(r.record) }, icon('edit'))));
  return [rows.length ? h('div', { class: 'list' }, rows.map(card)) : h('p', { class: 'muted small' }, 'Subscriptions, servicing and other costs that come round again. Insurance policies with a premium are listed here by themselves.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editRegular() }, '+ Add a regular cost'))];
}
function gearBlock(F, now) {
  const a = C.affordable(db, now, F), bought = db.gearPlans.filter(p => p.boughtAt);
  const card = x => { const p = x.plan, left = C.planLeft(p);
    return holdDel(h('div', { class: 'card bu-plan', 'data-id': p.id },
      h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, p.name), h('div', { class: 'muted small' }, [`${m(p.saved || 0)} saved of ${m(p.price)}`, `${p.priority || 'Medium'} priority`, p.by && `by ${fmtShort(p.by)}`].filter(Boolean).join(' · '))),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => editPlan(p) }, icon('edit'))),
      h('p', { class: 'small ' + (x.fits ? 'bu-good' : 'bu-bad') }, x.ready ? 'Saved in full: you can buy it.' : x.monthly > 0 ? `${m(x.monthly)} a month${x.fits ? ': fits what you usually have left over.' : ': more than you usually have left over.'}` : `${m(left)} still to save. Set a buy-by date or a monthly amount to plan it.`),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => addSavings(p) }, 'Add savings'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => boughtIt(p) }, 'Bought it'))), 'gear plan', p.name, () => remove('gearPlans', p.id)); };
  return [h('p', { class: 'small' }, `Usually left over (the average of the last three months, after costs and tax): ${m(a.avg)} a month.`),
    a.plans.length ? h('div', { class: 'list' }, a.plans.map(card)) : h('p', { class: 'muted small' }, 'A wish list with a plan: the price, how much it matters and when you want it. Vdex works out what to put aside each month and whether it fits.'),
    bought.length > 0 && h('p', { class: 'small muted' }, `Bought: ${bought.map(p => p.name).join(', ')}. They are in Equipment.`),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editPlan() }, '+ Gear to save for'))];
}
function milesBlock() {
  const list = db.costs.filter(c => c.kind === 'mile').sort((a, b) => b.date.localeCompare(a.date));
  return [list.length ? h('div', { class: 'list' }, list.map(c => holdDel(h('button', { class: 'card tap bu-mile', type: 'button', 'data-id': c.id, onclick: () => editMile(c) },
    h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, C.mileText(c)), h('div', { class: 'muted small' }, [fmtShort(c.date), c.note].filter(Boolean).join(' · '))), h('b', null, m(C.costAmount(c))))), 'journey', C.mileText(c), () => remove('costs', c.id))))
    : h('p', { class: 'muted small' }, 'Log the journeys you drive for work, at your own rate per mile or kilometre. They count as Travel & mileage costs.'),
  h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => editMile() }, '+ Log a journey'))];
}
function jobsBlock(span) {
  const jobs = C.jobProfits(db, span);
  if (!jobs.length) return h('p', { class: 'muted small' }, 'Jobs with a quote show here, the quote against what they cost you (the actual costs on the booking’s budget, the estimate where none is known yet).');
  const row = j => h('li', null, h('button', { class: 'bu-tap', type: 'button', onclick: () => openBookingMoney(j.booking) }, h('strong', null, j.booking.title || 'A job'), h('span', { class: 'small' + (j.margin < 0 ? ' bu-bad' : '') }, `${m(j.margin)} left of ${m(j.quoted)} quoted${j.pct != null ? ` (${j.pct}%)` : ''} · costs ${m(j.cost)}`)));
  const most = jobs.slice(0, 3), least = jobs.slice(Math.max(most.length, jobs.length - 3)).reverse(); // never a job already under Most
  return [h('h4', null, 'Most profitable'), h('ul', { class: 'bu-jobs' }, most.map(row)), least.length > 0 && h('h4', null, 'Least profitable'), least.length > 0 && h('ul', { class: 'bu-jobs' }, least.map(row))];
}
function reviewBlock(y, F) {
  const r = C.yearReview(db, y, F), d = (now, was) => (r.last.any ? ` (${now >= was ? '+' : '−'}${m(Math.abs(now - was))} on ${r.last.name})` : '');
  return [h('ul', { class: 'bu-review' },
    h('li', null, `Earned: ${m(r.earned)}${d(r.earned, r.last.earned)}`), h('li', null, `Costs: ${m(r.costs)}${d(r.costs, r.last.costs)}`), h('li', null, `Profit: ${m(r.profit)}${d(r.profit, r.last.profit)}`),
    h('li', null, `Set aside for tax: ${m(r.tax)}${C.taxPct(F) ? ` (${C.taxWords(F)})` : ''}`)),
  r.clients.length > 0 && h('p', { class: 'small' }, 'Top clients: ' + r.clients.map(c => `${c.name} ${m(c.amount)}`).join(', ') + '.'),
  r.cats.length > 0 && h('p', { class: 'small' }, 'Top costs: ' + r.cats.map(c => `${c.name} ${m(c.amount)}`).join(', ') + '.'),
  h('p', { class: 'small muted' }, C.NOT_ADVICE),
  h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportYear(y) }, icon('download'), ' Spreadsheet for the accountant (CSV)'))];
}
