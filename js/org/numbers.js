// Vdex for Organisations: a team's quote and invoice numbers (B4c, idea 7; docs/organisations-design.md §15.16, §8.7).
//
// The scheme, and why: the team's server holds one counter per kind (and, for a team whose numbers start again each
// year, one per kind and year), and adds one to it for each number a device takes (POST …/number). Only a device online
// can take one, so two devices never use the same number, offline or not: a document made offline is a draft with no
// number ("Gets its number when you are online"), which cannot be sent or printed, and it takes its number as soon as
// the device is back online (this device remembers which it saved without one, and takes theirs on the next sync).
// Ranges handed to each device, or prefixes per device, would let a device number offline, but they make numbers jump
// between devices, leave every unused range as a gap, and break the plain run a client and an accountant expect; a
// number is needed only when a document is sent, which needs a connection anyway. The server learns a count and, with
// yearly numbers, a year: never what a document is, for whom, or for how much.
//
// What a number looks like is the team's (billing:main, which only an admin's device writes): the prefix (Settings →
// Work & billing, as before), the year or not (`numYear`), starting again at 1 each year or not (`numYearly`, only with
// the year), and how many digits (`numPad`, 3 to 6; 4 as before). Numbers never go backwards (the server refuses it).
// A number is never taken back: an invoice that has one is not deleted in a team but made void, and keeps its number;
// the admins' list (card below) shows each number with its booking and marks each gap with why there can be one.
// Loaded with import() only: by js/org/shell.js when a team's document needs its number, and by the Team page.
import { h, toast } from '../util.js';
import * as store from '../store.js';
import { flow, act, said, out } from './members.js';
import { ApiError } from './api.js';
import { css } from './where.js';

export const PAD = { min: 3, max: 6, base: 4 };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const yearOf = iso => { const y = /^(\d{4})-\d{2}-\d{2}$/.exec(String(iso || '')); return y ? Number(y[1]) : new Date().getFullYear(); };
const pad = bl => { const n = Number(bl && bl.numPad); return Number.isInteger(n) && n >= PAD.min && n <= PAD.max ? n : PAD.base; };
const prefixOf = (bl, kind) => String((bl && (kind === 'quote' ? bl.quotePrefix : bl.invoicePrefix)) || '');
export const yearly = bl => !!(bl && bl.numYear && bl.numYearly);
// A number as the team writes it: prefix, the year and a dash (when the team shows it), and the count to its digits.
export const format = (bl, kind, n, y) => prefixOf(bl, kind) + (bl && bl.numYear ? y + '-' : '') + String(n).padStart(pad(bl), '0');
// A written number → { y, n } by the team's format now, or null where it is not one (an older format, typed by hand).
export function parse(bl, kind, text) {
  const p = prefixOf(bl, kind), s = String(text || '');
  if (!s.startsWith(p)) return null;
  const m = (bl && bl.numYear ? /^(\d{4})-(\d+)$/ : /^()(\d+)$/).exec(s.slice(p.length));
  return m ? { y: m[1] ? Number(m[1]) : null, n: Number(m[2]) } : null;
}

// What a request names of the year: its counter (yearly numbers), or, for numbers that show the year from the one
// counter, the year they are written with, so they never meet a number written when the team started again each year.
const yearKey = (bl, y) => (yearly(bl) ? { y } : bl && bl.numYear ? { y, plain: true } : {});
const ask = (T, body) => T._.req('number', { body }).then(r => r.n);
const soft = e => e instanceof ApiError && ['offline', 'timeout', 'busy', 'server', 'not-ready', 'closed', 'read-only'].includes(e.code);

/* ------------------------------------- taking a number (js/money.js takeNumber) ------------------------------------- */
// The drafts this device saved with no number, by team: they take theirs on the next sync (kept in this browser only).
const LATER = tid => 'vdex-org-numlater:' + tid;
const laterList = tid => { try { const v = JSON.parse(localStorage.getItem(LATER(tid)) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; } };
function later(T, key, on) {
  const l = laterList(T.tid).filter(k => k !== key); if (on) l.push(key);
  try { if (l.length) localStorage.setItem(LATER(T.tid), JSON.stringify(l.slice(-200))); else localStorage.removeItem(LATER(T.tid)); } catch { /* private window: the page asks again when the document is opened */ }
}
const asked = new Map();
const shownNow = () => (store.spaceShown ? store.spaceShown() : null);   // (a store from before teams has none)
// The number for a booking's quote or invoice, once, from the server, written as the team writes numbers.
export async function take(T, id, kind) {
  const k = id + ':' + kind, sp = shownNow();
  if (Date.now() - (asked.get(k) || 0) < 5e3) return;
  const b0 = store.byId('bookings', id), doc0 = b0 && b0[kind];
  if (!isObj(doc0) || doc0.number || !T.can('money')) { later(T, k, false); return; }
  asked.set(k, Infinity);
  const bl = store.db.billing || {}, y = yearOf(doc0.date);
  let n = null;
  try { n = await ask(T, { kind, ...yearKey(bl, y) }); } catch (e) { if (!soft(e)) console.warn('org:', e); }
  asked.set(k, Date.now());
  if (n == null) { later(T, k, true); return; }   // offline: a draft, which takes its number on the next sync
  later(T, k, false);
  if (shownNow() !== sp) return;
  store.update(d => { const x = d.bookings.find(z => z.id === id), doc = x && x[kind]; if (isObj(doc) && !doc.number) { x[kind] = { ...doc, number: format(d.billing || bl, kind, n, y), updatedAt: Date.now() }; x.updatedAt = x[kind].updatedAt; } });   // (a new object: the one shown may be the synced copy's own, which must not change under it)
}
// Back online (a sync): the drafts this device saved without a number take theirs now.
export function catchUp(T) {
  for (const k of laterList(T.tid)) { const [id, kind] = k.split(':'); if (id && (kind === 'quote' || kind === 'invoice')) take(T, id, kind); }
}

/* ---------------------------------------------- the admins' list ---------------------------------------------- */
// The numbers in use on the bookings this device holds, for one kind (and year, with yearly numbers), in order, each
// with its booking and whether it is void; and the gaps between them up to where the counter stands.
export function register(db, kind, y = null, top = 0) {
  const bl = db.billing || {}, used = new Map(), odd = [];
  for (const b of Array.isArray(db.bookings) ? db.bookings : []) {
    const doc = b && b[kind]; if (!isObj(doc) || !doc.number) continue;
    const p = parse(bl, kind, doc.number);
    if (!p || (yearly(bl) && p.y !== y)) { if (!p) odd.push({ number: doc.number, title: b.title || '', status: doc.status || '' }); continue; }
    (used.get(p.n) || used.set(p.n, []).get(p.n)).push({ number: doc.number, title: b.title || '', status: doc.status || '', id: b.id });
  }
  const max = Math.max(top, ...used.keys(), 0), rows = [];
  for (let n = Math.min(1, max) || 1; n <= max; n++) rows.push(used.has(n) ? { n, docs: used.get(n) } : { n, gap: true });
  return { rows: max ? rows : [], odd, top: max };
}

// card(el, team) → destroy(): numbering for the team's admins (format, where the counters stand, the list). With Money only.
export function card(el, T) {
  css('rates');
  let dead = false, peeked = { quote: null, invoice: null }, kind = 'invoice';
  const draw = () => {
    if (dead) return;
    if (!T.can('money') || !T.can('admin')) { el.replaceChildren(); return; }
    const bl = store.db.billing || {}, y = new Date().getFullYear(), reg = register(store.db, kind, yearly(bl) ? y : null, peeked[kind] || 0);
    const gaps = reg.rows.filter(r => r.gap).length;
    el.replaceChildren(h('section', { class: 'card org-card org-numbers', 'aria-labelledby': 'org-num-h' },
      h('h2', { id: 'org-num-h' }, 'Quote and invoice numbers'),
      h('p', { class: 'muted small' }, `Next ${kind}: ${peeked[kind] == null ? '…' : format(bl, kind, peeked[kind] + 1, y)}. Each number is handed out by your team’s server, so no two devices use the same one, even when someone works offline: a document made offline gets its number when that device is back online.`),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-num-format': '', disabled: !!out(T), onclick: () => formatSheet(T, () => look()) }, 'Number format…'),
        h('button', { class: 'btn ghost', type: 'button', 'data-num-kind': '', 'aria-pressed': String(kind === 'quote'), onclick: () => { kind = kind === 'invoice' ? 'quote' : 'invoice'; draw(); look(); } }, kind === 'invoice' ? 'Show quotes' : 'Show invoices')),
      reg.rows.length ? h('ol', { class: 'org-num-list', 'aria-label': `${kind === 'invoice' ? 'Invoice' : 'Quote'} numbers${yearly(bl) ? ' in ' + y : ''}` }, reg.rows.slice(-200).map(r => h('li', { class: r.gap ? 'org-num-gap' : '', 'data-num': String(r.n) },
        r.gap ? [h('strong', null, format(bl, kind, r.n, y)), h('span', { class: 'muted small' }, ' Not on any booking here')]
          : r.docs.map(d => h('span', null, h('strong', null, d.number), ' ', d.title, d.status === 'Void' ? h('em', { class: 'org-num-void' }, ' void') : h('span', { class: 'muted small' }, ' ' + d.status)))))) : h('p', { class: 'muted small' }, `No ${kind} has a number yet.`),
      gaps ? h('p', { class: 'muted small org-num-why' }, 'A number not on any booking here was taken but not kept: the booking was deleted or archived, the document was deleted before it was sent, or two devices numbered the same document at once and one number was left over. Numbers never go back, so a gap stays a gap. An invoice with a number is never deleted in a team: it is made void and keeps its number.') : null,
      reg.odd.length ? h('p', { class: 'muted small' }, `Also in use, in an earlier format: ${reg.odd.slice(0, 20).map(d => d.number).join(', ')}.`) : null));
  };
  const look = async () => {
    if (!T.can('money') || !T.can('admin')) return;
    const bl = store.db.billing || {}, y = new Date().getFullYear();
    for (const k of ['quote', 'invoice']) { try { peeked[k] = await ask(T, { kind: k, peek: true, ...yearKey(bl, y) }); } catch { /* offline: shown as … */ } }
    draw();
  };
  draw(); look();
  const offs = [T.on('change', () => { if (el.isConnected) draw(); })];
  return () => { dead = true; offs.forEach(f => f()); };
}

// The team's number format, and where the next number starts (never lower than where the counter stands).
export function formatSheet(T, after = () => {}) {
  const bl = store.db.billing || {}, F = flow('Number format', { keeps: true }), y = new Date().getFullYear();
  const box = (id, label, input) => h('div', { class: 'field' }, h('label', { for: id }, label), input);
  const qp = h('input', { id: 'org-num-qp', type: 'text', maxLength: 20, value: bl.quotePrefix || '' }), ip = h('input', { id: 'org-num-ip', type: 'text', maxLength: 20, value: bl.invoicePrefix || '' });
  const year = h('input', { type: 'checkbox', id: 'org-num-year', checked: !!bl.numYear }), restart = h('input', { type: 'checkbox', id: 'org-num-yearly', checked: yearly(bl), disabled: !bl.numYear });
  year.onchange = () => { restart.disabled = !year.checked; if (!year.checked) restart.checked = false; show(); };
  const digits = h('select', { id: 'org-num-pad', onchange: () => show() }, Array.from({ length: PAD.max - PAD.min + 1 }, (_, i) => PAD.min + i).map(n => h('option', { value: n, selected: n === pad(bl) }, String(n))));
  const next = h('input', { id: 'org-num-next', type: 'number', min: 1, step: 1, inputMode: 'numeric', placeholder: 'As it is', 'aria-describedby': 'org-num-next-hint' });
  const qnext = h('input', { id: 'org-num-qnext', type: 'number', min: 1, step: 1, inputMode: 'numeric', placeholder: 'As it is', 'aria-describedby': 'org-num-next-hint' });
  const sample = h('p', { class: 'small', 'aria-live': 'polite' });
  const now = () => ({ ...bl, quotePrefix: qp.value, invoicePrefix: ip.value, numYear: year.checked, numYearly: year.checked && restart.checked, numPad: Number(digits.value) });
  const show = () => { sample.textContent = 'Your next invoice will look like ' + format(now(), 'invoice', Number(next.value) || 1, y) + '.'; };
  qp.oninput = ip.oninput = next.oninput = show; restart.onchange = show;
  F.step('Number format',
    h('div', { class: 'grid2' }, box('org-num-qp', 'Quote prefix', qp), box('org-num-ip', 'Invoice prefix', ip)),
    h('label', { class: 'check', for: 'org-num-year' }, year, h('span', null, 'Put the year in each number')),
    h('label', { class: 'check', for: 'org-num-yearly' }, restart, h('span', null, 'Start again at 1 each year')),
    box('org-num-pad', 'Digits', digits),
    h('div', { class: 'grid2' }, box('org-num-qnext', 'Next quote number', qnext), box('org-num-next', 'Next invoice number', next)), h('p', { class: 'muted small', id: 'org-num-next-hint' }, 'Only to move it on (for example to follow your old invoices). It can never go back to a number already handed out.'),
    sample,
    h('div', { class: 'actions' }, act(F, 'Save', async () => {
      const v = now();
      for (const [kind, inp] of [['quote', qnext], ['invoice', next]]) {   // (the next quote number too: B4c, after review)
        if (inp.value === '') continue;
        const n = Number(inp.value); if (!Number.isInteger(n) || n < 1) { inp.focus(); throw said('The next number is a whole number from 1.'); }
        try { await ask(T, { kind, set: n - 1, ...yearKey(v, y) }); }
        catch (e) { if (e && e.code === 'bad-request') { inp.focus(); throw said(`That ${kind} number has been handed out already: numbers never go back.`); } throw e; }
      }
      store.update(d => { d.billing = { ...(d.billing || {}), quotePrefix: v.quotePrefix, invoicePrefix: v.invoicePrefix, numYear: v.numYear, numYearly: v.numYearly, numPad: v.numPad, updatedAt: Date.now() }; });
      toast('The number format is saved.'); F.close(); after();
    })));
  show();
  return F;
}
