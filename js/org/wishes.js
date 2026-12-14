// Vdex for Organisations: the team's gear wish list, rent or buy, and replacement reminders (Team Budget, track tb2;
// docs/organisations-design.md §15.17). Anyone who may write Equipment adds what the team should buy: its name, why,
// how much it matters and when it is wanted (`gwish:<id>`, under the Equipment key); its price, what is set aside for it
// and a day's hire of one are money, in its money part (`gwmoney:<id>`, MONEY_SPLIT.gwish), so only Money holders see
// or set them. Buying one may need approval (team:main approve.more 'gear-buy', decided by one who holds Money; the
// request names the item, never its price). "Bought it" puts it into Equipment with the day and what it cost (its value
// and price under Money, as every item's are). Rent or buy sets what the team has spent hiring such an item, over its
// shoots in the last twelve months, against buying one; and items older than the team's replacement age (billing:main
// `replaceYears`, 5 unless an admin changes it) are listed to replace. Worked out on the device. Loaded with import() only.
import { h, toast, announce, sheet, fmtShort, todayISO, uid } from '../util.js';
import * as store from '../store.js';
import { TB } from './proto.js';
import { css } from './where.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const has = v => v !== '' && v != null && Number.isFinite(Number(v));
const cur = () => (store.db.profile || {}).currency || '$';
export const fmt = n => { const v = Math.round(num(n) * 100) / 100, c = cur(); return (c.length <= 2 ? c : c + ' ') + v.toLocaleString(undefined, { maximumFractionDigits: 2 }); };
export const CATS = ['Camera', 'Lens', 'Lighting', 'Audio', 'Support', 'Grip', 'Drone', 'Monitoring', 'Power', 'Media', 'Accessories', 'Other'];
export const PRIO = { high: 'Needed soon', medium: 'Would help', low: 'Some day' };
const fold = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const holdsMoney = T => T.can('money') && (T.me.role === 'admin' || T.me.role === 'member');

export const list = () => (Array.isArray(store.db.gearWishes) ? store.db.gearWishes.filter(w => isObj(w) && typeof w.id === 'string' && typeof w.name === 'string') : []);
const put = w => store.update(d => { const l = Array.isArray(d.gearWishes) ? d.gearWishes : (d.gearWishes = []); const i = l.findIndex(x => x && x.id === w.id); if (i >= 0) l[i] = { ...l[i], ...w, updatedAt: Date.now() }; else l.push({ ...w, updatedAt: Date.now() }); });
const mainOf = T => { const x = T._, l = x.local.get('team:main'); if (l && l.body) return l.body; const k = x.ridKey.get('team:main'), r = k ? x.rows.get(k) : null; return r && r.ok ? r.body : null; };
export const needs = T => { const a = (mainOf(T) || {}).approve; return !!(isObj(a) && Array.isArray(a.more) && a.more.includes('gear-buy')); };

/* ---------------------------------------------------- the list ---------------------------------------------------- */
// A new wish: → the record. Its price and the rest of its money only from a Money holder (others' are left out).
export async function add(T, w) {
  if (!T.budgetReady) throw new Error('Not every device in the team has the newest Vdex yet. The wish list can be used once they have.');
  if (!T.can('gear') || !T.can('edit') || !(T.me.role === 'admin' || T.me.role === 'member')) throw new Error('Adding to the wish list needs the Equipment page.');
  const name = String(w.name || '').trim().slice(0, 200); if (!name) throw new Error('Say what to buy.');
  const me = T.member(T.me.mid) || {};
  const rec = { id: uid(), name, why: String(w.why || '').slice(0, TB.note), cat: CATS.includes(w.cat) ? w.cat : 'Other', prio: PRIO[w.prio] ? w.prio : 'medium', want: /^\d{4}-\d{2}-\d{2}$/.test(w.want || '') ? w.want : '', by: T.me.mid, mid: T.me.mid, dept: Array.isArray(me.depts) && me.depts.length ? me.depts[0] : null, state: 'wish', appr: null, at: Date.now(), ...(holdsMoney(T) ? money(w) : {}) };
  if (list().length >= TB.wishes) throw new Error('The wish list is full: buy or drop something first.');
  put(rec);
  if (needs(T)) { const A = await import('./approvals.js'); const a = await A.ask(T, { what: 'gear-buy', ref: rec.id }); put({ id: rec.id, appr: a.id }); rec.appr = a.id; }
  return rec;
}
const money = w => Object.fromEntries(['price', 'saved', 'hire'].filter(k => has(w[k])).map(k => [k, Math.max(0, num(w[k]))]));
// A Money holder sets its price, what is set aside and a day's hire.
export function setMoney(T, id, w) { if (!holdsMoney(T)) throw new Error('Prices are for those with the Money page.'); put({ id, ...money(w) }); }
// Its approval: 'approved', 'waiting', 'declined', 'withdrawn', or '' (none needed or asked).
export async function stateOf(T, w) {
  if (!w.appr) return needs(T) ? 'unasked' : '';
  const A = await import('./approvals.js'); await A.refresh(T);
  const a = A.byId(w.appr); if (!a) return 'waiting';   // (not here yet)
  if (a.what !== 'gear-buy' || a.ref !== w.id) return needs(T) ? 'unasked' : '';   // (a request of something else approves nothing here)
  return A.stateNow(a.id) || 'waiting';
}
// Bought: into Equipment with the day and what it cost (value and price, which only Money holders read), and marked bought.
export async function bought(T, id, { price, on = todayISO() } = {}) {
  const w = list().find(x => x.id === id); if (!w) throw new Error('That wish is not on the list.');
  if (!T.can('gear') || !T.can('edit')) throw new Error('Buying needs the Equipment page.');
  const st = await stateOf(T, w);
  if (st && st !== 'approved') throw new Error(st === 'unasked' ? 'Buying it needs approval: ask for it first.' : 'Buying it needs approval, and it is ' + st + '.');
  const gid = uid(), cost = has(price) ? num(price) : has(w.price) ? num(w.price) : null;
  store.update(d => {
    d.gear = Array.isArray(d.gear) ? d.gear : [];
    d.gear.push({ id: gid, name: w.name, category: w.cat === 'Other' ? '' : w.cat, qty: 1, purchased: on, notes: w.why ? 'From the wish list: ' + w.why : 'From the wish list.', ...(cost != null && holdsMoney(T) ? { value: cost, price: cost } : {}), updatedAt: Date.now() });
    const x = d.gearWishes.find(y => y.id === id); if (x) { x.state = 'bought'; x.gear = gid; x.boughtAt = on; x.updatedAt = Date.now(); }
  });
  return gid;
}
export async function askFor(T, id) { const A = await import('./approvals.js'); const a = await A.ask(T, { what: 'gear-buy', ref: id }); put({ id, appr: a.id }); return a; }

/* ---------------------------------------------------- rent or buy ---------------------------------------------------- */
// What the team spent hiring such an item over the last twelve months (`since`): each booking's hired gear whose name
// matches the wish's (one holds the other's words), and its budget lines in Equipment hire that name it. Only on a device
// that holds Money (the costs are money). → { spent, shoots, days }.
const matches = (name, text) => { const a = fold(name), b = fold(text); return !!a && !!b && (b.includes(a) || a.includes(b)); };
export function hireSpend(db, name, since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)) {
  let spent = 0, shoots = 0, days = 0;
  for (const b of Array.isArray(db.bookings) ? db.bookings : []) {
    if (!b || b.status === 'Cancelled' || !(String(b.date || '') >= since)) continue;
    let here = 0; const seen = new Set();
    for (const r of [...(b.rentals || []), ...((b.hires || []).filter(x => x && x.item))]) if (r && matches(name, r.item)) { here += num(r.cost); if (r.id) seen.add('hire:' + r.id); }
    for (const l of b.budget && Array.isArray(b.budget.lines) ? b.budget.lines : []) if (l && !seen.has(l.src) && /hire|rent/i.test(String(l.cat || '')) && matches(name, l.desc)) here += has(l.actual) ? num(l.actual) : num(l.qty || 1) * num(l.rate);   // (a line Fill from booking made of a rental counted above is that rental)
    if (here > 0) { spent += here; shoots++; days += Math.max(1, Math.round((Date.parse(b.endDate || b.date) - Date.parse(b.date)) / 864e5) + 1); }
  }
  return { spent: Math.round(spent * 100) / 100, shoots, days };
}
// Rent or buy, in words: → { spent, shoots, price, payback, buy, text }.
export function rentOrBuy(db, w) {
  const s = hireSpend(db, w.name), price = has(w.price) ? num(w.price) : null, day = has(w.hire) && num(w.hire) > 0 ? num(w.hire) : null;
  const payback = price != null && day ? Math.ceil(price / day) : null;
  const base = s.shoots ? `Hiring one has cost ${fmt(s.spent)} over ${s.shoots} shoot${s.shoots === 1 ? '' : 's'} in the last 12 months.` : 'No hire of one in the last 12 months.';
  if (price == null) return { ...s, price, payback, buy: null, text: base + ' Add its price to compare.' };
  const buy = s.spent >= price;
  return { ...s, price, payback, buy, text: base + ` Buying one costs ${fmt(price)}: ` + (buy ? 'hiring has already cost more than buying.' : `hiring has cost ${Math.round(s.spent / price * 100)}% of that so far.`) + (payback ? ` At ${fmt(day)} a day, it pays for itself after ${payback} hire day${payback === 1 ? '' : 's'}.` : '') };
}
// Equipment to replace: items bought more than the team's replacement age ago, or marked retired. → [{ g, years, why }].
export const replaceYears = db => { const n = num((db.billing || {}).replaceYears); return n >= 1 && n <= 50 ? n : 5; };
export function toReplace(db, today = todayISO()) {
  const yrs = replaceYears(db), out = [];
  for (const g of Array.isArray(db.gear) ? db.gear : []) {
    if (!g || !g.id) continue;
    const age = /^\d{4}-\d{2}-\d{2}$/.test(g.purchased || '') ? (Date.parse(today) - Date.parse(g.purchased)) / (365.25 * 864e5) : null;
    if (g.condition === 'retired') out.push({ g, years: age, why: 'Marked retired' });
    else if (age != null && age >= yrs) out.push({ g, years: age, why: `Bought ${Math.floor(age)} years ago` });
  }
  return out;
}

/* ---------------------------------------------------- on screen ---------------------------------------------------- */
const STATE = { approved: 'Approved to buy', waiting: 'Waiting for approval', declined: 'Not approved', withdrawn: 'Withdrawn', unasked: 'Needs approval', '': '' };
// The Team page's "Gear wish list" card (with Equipment): what the team wants, by how much it matters; with Money, each
// one's price, what is set aside, rent or buy, and what is due to be replaced.
export function card(el, T) {
  css('tb');
  let gone = false;
  const draw = async () => {
    if (!T.can('gear') || T.me.role === 'guest' || T.me.role === 'freelancer') { el.replaceChildren(); return; }
    const money = holdsMoney(T), may = T.budgetReady && T.can('edit'), db = store.db, open = list().filter(w => w.state !== 'bought' && w.state !== 'dropped').sort((a, b) => ['high', 'medium', 'low'].indexOf(a.prio) - ['high', 'medium', 'low'].indexOf(b.prio) || String(a.want || '9').localeCompare(String(b.want || '9')));
    const states = new Map(); for (const w of open) states.set(w.id, await stateOf(T, w).catch(() => ''));
    const old = money ? toReplace(db) : [];
    if (gone) return;
    const nameOf = mid => { const m = T.member(mid); return (m && (m.name || m.email)) || 'Someone'; };
    el.replaceChildren(h('section', { class: 'card org-card org-tb-card org-tb-wishes', 'aria-labelledby': 'org-wish-h' },
      h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-wish-h' }, 'Gear wish list'), may ? h('button', { class: 'btn ghost', type: 'button', 'data-wish-new': '', onclick: () => addSheet(T, draw) }, 'Add to the list') : null),
      !T.budgetReady ? h('p', { class: 'muted small' }, 'The wish list can be used once every device in the team has the newest Vdex.') : null,
      open.length ? h('ul', { class: 'org-tb-list' }, open.map(w => { const st = states.get(w.id), rb = money ? rentOrBuy(db, w) : null; return h('li', { class: 'org-tb-row', 'data-wish': w.id },
        h('span', null, h('strong', null, w.name), ' ', h('span', { class: 'muted small' }, [PRIO[w.prio] || '', w.want ? 'by ' + fmtShort(w.want) : '', 'asked by ' + nameOf(w.mid)].filter(Boolean).join(' · ')), w.why ? h('span', { class: 'small', style: 'display:block' }, w.why) : null,
          rb ? h('span', { class: 'small org-tb-rob', style: 'display:block' }, rb.text) : null),
        money && has(w.price) ? h('span', { class: 'org-tb-amt' }, fmt(w.price) + (has(w.saved) && num(w.saved) > 0 ? ` (${fmt(w.saved)} set aside)` : '')) : null,
        st ? h('span', { class: 'org-tb-state org-tb-' + (st === 'approved' ? 'ok' : st === 'declined' ? 'over' : 'warn') }, STATE[st] || st) : null,
        h('span', { class: 'actions' },
          money && may ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Price of ' + w.name, onclick: () => priceSheet(T, w, draw) }, 'Price') : null,
          may && st === 'unasked' ? h('button', { class: 'btn ghost small', type: 'button', 'data-wish-ask': w.id, onclick: async () => { try { await askFor(T, w.id); toast('Asked for approval.'); draw(); } catch (e) { toast(e.message); } } }, 'Ask to buy') : null,
          may && (!st || st === 'approved') ? h('button', { class: 'btn ghost small', type: 'button', 'data-wish-bought': w.id, 'aria-label': 'Bought: ' + w.name, onclick: () => boughtSheet(T, w, draw) }, 'Bought it') : null,
          may && (w.mid === T.me.mid || T.me.role === 'admin') ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Drop ' + w.name, onclick: () => { put({ id: w.id, state: 'dropped' }); toast('Dropped from the list.'); } }, 'Drop') : null)); })) : h('p', { class: 'muted small' }, 'Nothing on the list. Add what the team should buy, and why.'),
      money ? h('div', null, h('h3', null, 'Due to be replaced'), old.length ? h('ul', { class: 'org-tb-list' }, old.map(({ g, why }) => h('li', { class: 'org-tb-row', 'data-replace': g.id },
        h('span', null, h('strong', null, g.name), ' ', h('span', { class: 'muted small' }, why)),
        may ? h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Add a replacement for ' + g.name + ' to the wish list', onclick: async () => { try { await add(T, { name: g.name, cat: CATS.includes(g.category) ? g.category : 'Other', why: 'To replace the one ' + why.toLowerCase().replace(/^bought/, 'bought'), prio: 'medium' }); toast('Added to the wish list.'); } catch (e) { toast(e.message); } } }, 'Add to the list') : null))) :
        h('p', { class: 'muted small' }, `Nothing is older than ${replaceYears(db)} years or marked retired.`)) : null));
  };
  draw();
  const again = () => { if (el.isConnected) draw(); };
  const offs = [T.on('change', again), T.on('sync', again)];
  return () => { gone = true; offs.forEach(o => { try { o(); } catch { /* gone */ } }); };
}
const field = (id, label, input) => h('div', { class: 'field' }, h('label', { for: id }, label), input);
function addSheet(T, done) {
  const money = holdsMoney(T);
  const name = h('input', { id: 'org-wish-name', type: 'text', maxLength: 200, required: true, autocomplete: 'off' }), why = h('textarea', { id: 'org-wish-why', rows: 2, maxLength: TB.note });
  const cat = h('select', { id: 'org-wish-cat' }, CATS.map(c => h('option', { value: c }, c))), prio = h('select', { id: 'org-wish-prio' }, Object.entries(PRIO).map(([v, w]) => h('option', { value: v, selected: v === 'medium' }, w)));
  const want = h('input', { id: 'org-wish-want', type: 'date' }), price = h('input', { id: 'org-wish-price', type: 'number', min: 0, step: 'any', inputMode: 'decimal' }), hire = h('input', { id: 'org-wish-hire', type: 'number', min: 0, step: 'any', inputMode: 'decimal' });
  const s = sheet('Add to the wish list', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    try { await add(T, { name: name.value, why: why.value, cat: cat.value, prio: prio.value, want: want.value, ...(money ? { price: price.value, hire: hire.value } : {}) }); s.close(); toast(needs(T) ? 'Added. Buying it waits for approval.' : 'Added.'); announce('Added to the wish list'); done(); } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    field('org-wish-name', 'What to buy', name), field('org-wish-why', 'Why the team needs it', why), field('org-wish-cat', 'Category', cat), field('org-wish-prio', 'How much it matters', prio), field('org-wish-want', 'Wanted by (optional)', want),
    money ? h('div', { class: 'org-tb-pair' }, field('org-wish-price', 'Price (' + cur() + ')', price), field('org-wish-hire', 'Hiring one, a day (optional)', hire)) : h('p', { class: 'muted small' }, 'Those with the Money page add its price.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-wish-save': '' }, 'Add'))));
}
function priceSheet(T, w, done) {
  const box = (k, label) => h('input', { id: 'org-wish-' + k, type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: has(w[k]) ? num(w[k]) : '', 'aria-label': label });
  const price = box('p', 'Price'), saved = box('s', 'Set aside so far'), hire = box('h', 'Hiring one, a day');
  const s = sheet('Price of ' + w.name, h('form', { class: 'stack org-tb-form', onsubmit: e => { e.preventDefault(); try { setMoney(T, w.id, { price: price.value, saved: saved.value, hire: hire.value }); s.close(); toast('Saved.'); done(); } catch (err) { toast(err.message); } } },
    field('org-wish-p', 'Price (' + cur() + ')', price), field('org-wish-s', 'Set aside so far', saved), field('org-wish-h', 'Hiring one, a day', hire),
    h('p', { class: 'muted small' }, rentOrBuy(store.db, w).text),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'))));
}
function boughtSheet(T, w, done) {
  const money = holdsMoney(T), on = h('input', { id: 'org-wish-on', type: 'date', value: todayISO() }), price = h('input', { id: 'org-wish-paid', type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: has(w.price) ? num(w.price) : '' });
  const s = sheet('Bought it', h('form', { class: 'stack org-tb-form', onsubmit: async e => {
    e.preventDefault();
    try { await bought(T, w.id, { on: on.value || todayISO(), ...(money ? { price: price.value } : {}) }); s.close(); toast(`${w.name} is in Equipment now.`); announce('Added to Equipment'); done(); } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    h('p', null, `${w.name} goes into Equipment, with the day it was bought${money ? ' and what it cost (seen only with Money)' : ''}.`),
    field('org-wish-on', 'The day it was bought', on), money ? field('org-wish-paid', 'What it cost', price) : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-wish-done': '' }, 'Put it in Equipment'))));
}
