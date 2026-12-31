// Vdex for Organisations: the insurance and asset report (B3, idea 22; docs/organisations-design.md §15.12). For the
// admin, on a device that holds Equipment and Insurance: every item of the team's gear with its serial number, the day
// it was bought, what was paid for it, what it would cost to replace, its condition, who has it now and which of the
// team's insurance policies covers it, with totals by category and by policy and the items no live policy covers.
// Filtered by the day bought and by condition; saved as a spreadsheet (CSV) or printed from the print dialog.
//
// Worked out on this device from the team's own records: nothing new is asked of the server, and nothing is sent but
// the links the admin makes (an item's or a kit's `policy`) and what was paid (`price`, typed in the Paid column), each
// an ordinary write of that record. Fetched by import() from
// the Team page's Reports card (js/org/reports.js) only when it is opened.
//
// Fields it reads: its own, `price` (what one was bought for) and `policy` (the id of the policy that covers it, on an
// item or a kit); the gear page's `serial`, `purchased` and `value` (replacement value, each); and those of the other
// gear tracks, read defensively: `condition` ('ok' | 'repair' | 'retired', absent: ok; js/org/upkeep.js) and `out`
// (who has it now, absent: nobody; js/org/checkout.js). What was paid and what it is worth are money: drawn and saved
// only on a device that holds the Money page (an admin's always does).
import { h, sheet, toast, money as fmt, todayISO } from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { css } from './where.js';

export const CONDITIONS = ['ok', 'repair', 'retired'];
export const CONDITION_WORDS = { ok: 'OK', repair: 'Needs repair', retired: 'Retired' };
const CATS = ['Camera', 'Lens', 'Lighting', 'Audio', 'Support', 'Grip', 'Drone', 'Monitoring', 'Power', 'Media', 'Accessories', 'Other'];
const fold = c => String(c || '').trim().toLowerCase();
// The Equipment page's own filing (js/pages/gear.js tidyCategory), so the report's categories are the page's.
export const categoryOf = g => { const t = String((g && g.category) || '').trim(), f = fold(t); return CATS.find(x => [fold(x), fold(x) + 's', fold(x) + 'es'].includes(f)) || t || 'Other'; };
const qtyOf = g => Math.max(1, Math.floor(Number(g && g.qty)) || 1);
const amount = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// The other tracks' fields, read so that a record without them (or from an older Vdex) reads as "ok" and "nobody".
export const conditionOf = g => (g && CONDITIONS.includes(g.condition) ? g.condition : 'ok');
export const holderOf = g => (g && g.out && typeof g.out === 'object' && typeof g.out.to === 'string' && g.out.to ? g.out : null);

export const policyName = p => [p.type || 'Policy', p.provider, p.policy && '#' + p.policy].filter(Boolean).join(' · ');
// A policy covers from the day it is added until its renewal date; one with no date is taken as live.
const live = (p, today) => !isDay(p.renewal) || p.renewal >= today;

// How many of an item a kit holds (its gearQty; none named: 1, as on the Equipment page), never more than are owned.
const kitUnits = (k, g) => Math.min(qtyOf(g), Math.max(1, Math.floor(Number(k.gearQty && k.gearQty[g.id])) || 1));

// coverOf(db, g, today) → { policy, via: 'item' | 'kit', kit?, units, expired } or null: the policy linked to the item
// itself (all its units), else that of a kit the item is in (a live one first, then the one holding most), covering
// only the units that kit holds. Kits may share units, so two kits' units are never added up. A link to a policy that
// is gone is no cover.
export function coverOf(db, g, today) {
  const byId = new Map((db.insurance || []).filter(p => p && p.id).map(p => [p.id, p]));
  const found = [];
  if (g.policy && byId.has(g.policy)) found.push({ policy: byId.get(g.policy), via: 'item', units: qtyOf(g) });
  for (const k of db.kits || []) if (k && k.policy && byId.has(k.policy) && Array.isArray(k.gear) && k.gear.includes(g.id)) found.push({ policy: byId.get(k.policy), via: 'kit', kit: k, units: kitUnits(k, g) });
  if (!found.length) return null;
  const rank = c => (live(c.policy, today) ? 2e9 : 0) + (c.via === 'item' ? 1e9 : 0) + c.units;
  const best = found.reduce((a, c) => (rank(c) > rank(a) ? c : a));
  return { ...best, expired: !live(best.policy, today) };
}

// assets(db, { from, to, condition, today, money, nameOf }) → the report: { rows, byCategory, byPolicy, uncovered,
// total, money }. from / to: the days bought between (an item with no day bought is left out while either is set);
// today: the device's own date (renewal dates are local days); condition: '' for every one; money: false leaves every figure out; nameOf(mid): a member's name, for who has it.
export function assets(db, { from = '', to = '', condition = '', today = todayISO(), money = false, nameOf = () => '' } = {}) {
  const rows = [];
  for (const g of db.gear || []) {
    if (!g || !g.id) continue;
    if ((from || to) && !isDay(g.purchased)) continue;
    if (from && g.purchased < from) continue;
    if (to && g.purchased > to) continue;
    const cond = conditionOf(g);
    if (condition && cond !== condition) continue;
    const qty = qtyOf(g), cover = coverOf(db, g, today), out = holderOf(g);
    const row = {
      id: g.id, name: g.name || '', category: categoryOf(g), serial: g.serial || '', purchased: isDay(g.purchased) ? g.purchased : '', qty, condition: cond,
      holder: out ? (nameOf(out.to) || 'A team member') : '', due: out && isDay(out.due) ? out.due : '',
      policy: cover ? cover.policy.id : '', policyName: cover ? policyName(cover.policy) : '', via: cover ? cover.via : '', kit: cover && cover.kit ? cover.kit.name || '' : '',
      linked: g.policy || '', expired: !!(cover && cover.expired), units: cover && !cover.expired ? cover.units : 0,
    };
    row.covered = row.units >= qty; // a kit holding some of the units covers those only (row.units of row.qty)
    if (money) { row.price = amount(g.price); row.value = amount(g.value); row.total = (row.value || 0) * qty; row.paid = (row.price || 0) * qty; }
    rows.push(row);
  }
  rows.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  // sum(list, n): the items and figures of the rows, n(row) of each one's units (all of them unless said)
  const sum = (list, n = r => r.qty) => ({ items: list.reduce((s, r) => s + n(r), 0), ...(money ? { value: list.reduce((s, r) => s + n(r) * (r.value || 0), 0), paid: list.reduce((s, r) => s + n(r) * (r.price || 0), 0) } : {}) });
  const group = key => { const m = new Map(); for (const r of rows) { const k = key(r); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
  const byCategory = [...group(r => r.category)].map(([category, list]) => ({ category, ...sum(list) }));
  const policies = new Map((db.insurance || []).filter(p => p && p.id).map(p => [p.id, p]));
  const byPolicy = [...group(r => (r.units ? r.policy : null))].map(([id, list]) => {
    const p = policies.get(id), out = { id, name: policyName(p), ...sum(list, r => r.units) };
    if (money) { out.cover = amount(p.cover); out.short = out.cover != null && out.cover < out.value; }
    return out;
  }).sort((a, b) => a.name.localeCompare(b.name));
  const left = rows.filter(r => !r.covered);
  return { rows, byCategory, byPolicy, uncovered: { ...sum(left, r => r.qty - r.units), ids: left.map(r => r.id) }, total: sum(rows), money: !!money };
}

/* --------------------------------------------------- the CSV --------------------------------------------------- */
// A cell as a spreadsheet takes it: quoted where needed, and text that a spreadsheet would run as a formula made text.
const cell = v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const line = cells => cells.map(cell).join(',');
// assetCsv(report, sym) → the text of the spreadsheet: the items, then the totals by category and by policy.
export function assetCsv(R, sym = '') {
  const m = R.money, c = sym ? ` (${sym})` : '';
  const out = [line(['Item', 'Category', 'Serial number', 'Bought', 'Quantity', ...(m ? ['Paid each' + c, 'Replacement value each' + c, 'Replacement value' + c] : []), 'Condition', 'Who has it', 'Due back', 'Insurance policy', 'Covered'])];
  for (const r of R.rows) out.push(line([r.name, r.category, r.serial, r.purchased, r.qty, ...(m ? [r.price ?? '', r.value ?? '', r.total || ''] : []), CONDITION_WORDS[r.condition], r.holder, r.due, r.policyName + (r.via === 'kit' ? ` (kit ${r.kit})` : ''), r.covered ? 'Yes' : r.units ? `Partly: ${r.units} of ${r.qty}` : r.expired ? 'No: the policy has expired' : 'No']));
  out.push('', line(['By category', 'Items', ...(m ? ['Paid' + c, 'Replacement value' + c] : [])]));
  for (const x of R.byCategory) out.push(line([x.category, x.items, ...(m ? [x.paid, x.value] : [])]));
  out.push('', line(['By policy', 'Items', ...(m ? ['Replacement value' + c, 'Sum insured' + c] : [])]));
  for (const x of R.byPolicy) out.push(line([x.name, x.items, ...(m ? [x.value, x.cover ?? ''] : [])]));
  out.push(line(['Not covered', R.uncovered.items, ...(m ? [R.uncovered.value, ''] : [])]));
  out.push('', line(['Total', R.total.items, ...(m ? [R.total.value, ''] : [])]));
  return '﻿' + out.join('\r\n');
}

/* --------------------------------------------------- the sheet --------------------------------------------------- */
// May this device draw the report? The admin's, holding Equipment and Insurance (js/org/reports.js asks the same).
export const may = T => !!T && T.can('admin') && T.can('gear') && T.can('insurance');

const S = { from: '', to: '', condition: '' }; // the filters, kept while Vdex is open

function report(T) {
  const db = store.db, names = new Map((T.members ? T.members() : []).map(m => [m.mid, m.name || m.email || '']));
  return assets(db, { ...S, today: todayISO(), money: T.can('money'), nameOf: mid => names.get(mid) || '' });
}

// link(T, list, id, policy): an item ('gear') or a kit ('kits') linked to a policy ('' takes the link away). One
// ordinary write of that record, as an edit on the Equipment page is.
export function link(T, list, id, policy) {
  if (!may(T)) return false;
  const rec = (store.db[list] || []).find(x => x.id === id); if (!rec) return false;
  if ((rec.policy || '') === (policy || '')) return true;
  if (!T.gate()) return false;
  const next = { ...rec }; if (policy) next.policy = policy; else delete next.policy;
  store.upsert(list, next);
  return true;
}

// setPrice(T, id, typed): what one of an item was bought for, entered in the report's Paid column ('' takes it away).
// Only where the device holds Money, as the column is; one ordinary write of the item, as link() is.
export function setPrice(T, id, typed) {
  if (!may(T) || !T.can('money')) return false;
  const g = (store.db.gear || []).find(x => x.id === id); if (!g) return false;
  const n = String(typed ?? '').trim() === '' ? null : Number(typed);
  if (n != null && !(Number.isFinite(n) && n >= 0 && n <= 1e9)) return false;
  if ((amount(g.price) ?? null) === n) return true;
  if (!T.gate()) return false;
  const next = { ...g }; if (n == null) delete next.price; else next.price = Math.round(n * 100) / 100;
  store.upsert('gear', next);
  return true;
}

function table(head, rows, cls = '') {
  return h('div', { class: 'org-rep-scroll' }, h('table', { class: 'org-rep-table ' + cls },
    h('thead', null, h('tr', null, head.map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, rows)));
}

function body(T, R, redraw) {
  const sym = (store.db.profile && store.db.profile.currency) || '$', m = R.money, f = v => (v == null ? '' : fmt(v, sym));
  const policies = [...(store.db.insurance || [])].filter(p => p && p.id).sort((a, b) => policyName(a).localeCompare(policyName(b)));
  const pick = (list, rec, label) => h('select', { class: 'org-rep-policy', 'aria-label': label, 'data-link': list + ':' + rec.id, onchange: e => { if (!link(T, list, rec.id, e.target.value)) redraw(); } },
    h('option', { value: '' }, 'No policy'), policies.map(p => h('option', { value: p.id, selected: (rec.policy || '') === p.id }, policyName(p))));
  const date = (key, label) => h('label', { class: 'org-rep-filter' }, label, h('input', { type: 'date', value: S[key], 'data-filter': key, onchange: e => { S[key] = e.target.value; redraw(); } }));
  const gearById = new Map((store.db.gear || []).map(g => [g.id, g]));
  return [
    h('p', { class: 'muted small' }, 'Every item of the team’s equipment, with what covers it. Enter what one of each was bought for under Paid. Link an item, or a whole kit, to one of the team’s policies. Vdex only compares the figures entered: your policy and your insurer decide what a claim pays.'),
    h('div', { class: 'org-rep-filters' }, date('from', 'Bought from'), date('to', 'to'),
      h('label', { class: 'org-rep-filter' }, 'Condition', h('select', { 'data-filter': 'condition', onchange: e => { S.condition = e.target.value; redraw(); } },
        h('option', { value: '' }, 'Any'), CONDITIONS.map(c => h('option', { value: c, selected: S.condition === c }, CONDITION_WORDS[c]))))),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', null, String(R.total.items)), h('span', null, 'items')),
      m && h('div', { class: 'stat' }, h('b', null, f(R.total.value)), h('span', null, 'replacement value')),
      h('div', { class: 'stat' + (R.uncovered.items ? ' org-rep-bad' : '') }, h('b', null, String(R.uncovered.items)), h('span', null, 'not covered'))),
    R.uncovered.items > 0 && h('div', { class: 'warn small', 'data-uncovered': R.uncovered.items }, icon('warn'), ` ${R.uncovered.items} item${R.uncovered.items === 1 ? ' is' : 's are'} not covered by a policy that is in force${m && R.uncovered.value ? ` (${f(R.uncovered.value)} to replace)` : ''}. They are marked below.`),
    policies.length === 0 && h('p', { class: 'muted small' }, 'The team has no insurance policies yet. Add them on the Insurance page, then link items to them here.'),
    R.rows.length
      ? table(['Item', 'Serial', 'Bought', ...(m ? ['Paid', 'Value'] : []), 'Condition', 'Who has it', 'Policy'], R.rows.map(r => h('tr', { 'data-id': r.id, class: r.covered ? '' : 'org-rep-uncovered' },
        h('th', { scope: 'row' }, r.name + (r.qty > 1 ? ` ×${r.qty}` : ''), h('div', { class: 'muted small' }, r.category)),
        h('td', null, r.serial), h('td', null, r.purchased),
        m && h('td', { class: 'num' }, h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', class: 'org-rep-paid', 'aria-label': 'Paid for one ' + r.name, 'data-paid': r.id, value: r.price ?? '', onchange: e => { if (!setPrice(T, r.id, e.target.value)) redraw(); } })), m && h('td', { class: 'num' }, f(r.total || r.value)),
        h('td', null, CONDITION_WORDS[r.condition]), h('td', null, r.holder, r.due && h('div', { class: 'muted small' }, 'due ' + r.due)),
        h('td', null, gearById.has(r.id) && pick('gear', gearById.get(r.id), 'Policy for ' + r.name),
          r.via === 'kit' && h('div', { class: 'muted small' }, 'Covered with the kit ' + r.kit),
          !r.covered && h('div', { class: 'org-rep-flag' }, r.units ? `Partly covered: ${r.units} of ${r.qty} in the kit` : r.expired ? 'Policy expired' : 'Not covered')))))
      : h('p', { class: 'muted' }, store.db.gear.length ? 'No item matches these filters.' : 'The team has no equipment yet.'),
    (store.db.kits || []).length > 0 && h('div', null, h('h3', null, 'Kits'),
      h('p', { class: 'muted small' }, 'A kit linked to a policy covers the items in it that have no policy of their own, as many of each as the kit holds.'),
      h('div', { class: 'stack' }, store.db.kits.map(k => h('div', { class: 'org-rep-kit' }, h('span', { class: 'grow' }, k.name || 'Kit'), pick('kits', k, 'Policy for the kit ' + (k.name || '')))))),
    h('h3', null, 'By category'),
    table(['Category', 'Items', ...(m ? ['Paid', 'Value'] : [])], R.byCategory.map(x => h('tr', null, h('th', { scope: 'row' }, x.category), h('td', { class: 'num' }, String(x.items)), m && h('td', { class: 'num' }, f(x.paid)), m && h('td', { class: 'num' }, f(x.value))))),
    h('h3', null, 'By policy'),
    table(['Policy', 'Items', ...(m ? ['Value', 'Sum insured'] : [])], [
      ...R.byPolicy.map(x => h('tr', { class: x.short ? 'org-rep-uncovered' : '' }, h('th', { scope: 'row' }, x.name, x.short && h('div', { class: 'org-rep-flag' }, 'The sum insured is below their value')), h('td', { class: 'num' }, String(x.items)), m && h('td', { class: 'num' }, f(x.value)), m && h('td', { class: 'num' }, f(x.cover)))),
      h('tr', { class: R.uncovered.items ? 'org-rep-uncovered' : '' }, h('th', { scope: 'row' }, 'Not covered'), h('td', { class: 'num' }, String(R.uncovered.items)), m && h('td', { class: 'num' }, f(R.uncovered.value)), m && h('td', null, ''))]),
  ];
}

// The paper copy: the same tables, without the controls.
function paper(T, R) {
  const sym = (store.db.profile && store.db.profile.currency) || '$', m = R.money, f = v => (v == null ? '' : fmt(v, sym));
  const filters = [S.from && 'bought from ' + S.from, S.to && 'bought until ' + S.to, S.condition && CONDITION_WORDS[S.condition]].filter(Boolean).join(', ');
  return h('div', { class: 'org-rep-paper' },
    h('h1', null, 'Insurance and assets'), h('p', null, [T.name, new Date().toLocaleDateString(), filters].filter(Boolean).join(' · ')),
    h('table', { class: 'org-rep-table' }, h('thead', null, h('tr', null, ['Item', 'Category', 'Serial', 'Bought', 'Qty', ...(m ? ['Paid each', 'Value'] : []), 'Condition', 'Who has it', 'Policy'].map(x => h('th', null, x)))),
      h('tbody', null, R.rows.map(r => h('tr', null, [r.name, r.category, r.serial, r.purchased, r.qty, ...(m ? [f(r.price), f(r.total || r.value)] : []), CONDITION_WORDS[r.condition], r.holder, r.covered ? r.policyName + (r.via === 'kit' ? ' (kit)' : '') : r.units ? `PARTLY: ${r.units} of ${r.qty} (kit)` : r.expired ? 'EXPIRED' : 'NOT COVERED'].map(v => h('td', null, String(v))))))),
    h('h2', null, 'By policy'),
    h('table', { class: 'org-rep-table' }, h('tbody', null, [...R.byPolicy.map(x => [x.name, x.items, ...(m ? [f(x.value), f(x.cover)] : [])]), ['Not covered', R.uncovered.items, ...(m ? [f(R.uncovered.value), ''] : [])], ['Total', R.total.items, ...(m ? [f(R.total.value), ''] : [])]].map(c => h('tr', null, c.map(v => h('td', null, String(v))))))));
}

export async function saveCsv(T) {
  if (!may(T)) return false;
  if (!store.requirePaid('export')) return false;
  const { saveOrShare } = await import('../backup.js');
  const sym = (store.db.profile && store.db.profile.currency) || '';
  const ok = await saveOrShare(assetCsv(report(T), T.can('money') ? sym : ''), `vdex-insurance-assets-${todayISO()}.csv`, 'text/csv');
  if (ok) toast('Spreadsheet saved');
  return ok;
}
export async function print(T) {
  if (!may(T)) return;
  const { printElement } = await import('../callsheet.js');
  printElement(paper(T, report(T)));
}

// open(T): the report's sheet. Drawn again after each link made here and whenever the team's records change.
export function open(T) {
  if (!may(T)) { toast('Only the admin sees this report, on a device that holds Equipment and Insurance.'); return null; }
  css('reports');
  const box = h('div', { class: 'org-rep stack' });
  const draw = () => box.replaceChildren(...body(T, report(T), draw).flat(Infinity).filter(Boolean));
  draw();
  const off = store.subscribe(() => { if (box.isConnected) draw(); });
  const s = sheet('Insurance and assets', h('div', { class: 'stack' }, box,
    h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', type: 'button', 'data-rep': 'csv', onclick: () => saveCsv(T) }, icon('download'), ' Spreadsheet (CSV)'),
      h('button', { class: 'btn ghost', type: 'button', 'data-rep': 'print', onclick: () => print(T) }, icon('print'), ' Print'))), { onClose: () => off() });
  return s;
}
