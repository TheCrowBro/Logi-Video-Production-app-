// Vdex for Organisations: approvals (B4b, idea 3; docs/organisations-design.md §15.15). The admin chooses what needs
// approval (team:main `approve`): a booking moving to Confirmed (or past it), time off, a booking whose costs are above an
// amount (billing:main `approveOver`: money, so only devices holding Money know it), and who approves (any admin, or the
// department's lead: team:main depts[].lead; an admin may always). A request is a record of its own, `appr:<id>` under the
// team's key: what it is about (`what`, `ref`: the booking's id or the time-off span's), who asked and from which
// department, and its steps (ask, yes, no, withdraw), each signed by its writer's device (SIGN.appr), so whoever writes
// the record next cannot change who decided what. Its state is worked out on each device from the steps that check:
// waiting, approved, declined or withdrawn; the first decision stands. Until approved the thing does not take effect: a
// booking stays at its stage before (booking.approval names the request), time off is not busy. An approver cannot approve
// their own request, unless they are the team's only admin (then it says so). Requests show to approvers on the Team
// page (with their count) and as a notice on their device; no email. Loaded with import() only.
import { h, toast, announce, sheet, fmtShort, uid } from '../util.js';
import * as store from '../store.js';
import { APPROVE, TB } from './proto.js';
import { bodyOf } from './act.js';
import { css } from './where.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const newId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22); };
const BEFORE = ['', 'Enquiry', 'Quoted'];                 // stages before Confirmed: moving from one of these to a later one (not Cancelled) asks
const AFTER = ['Confirmed', 'Prepped', 'Shot', 'In post', 'Delivered', 'Archived'];
// Moving a booking to Archived never needs approval (an owner's decision, as Cancelled never does): from the editor, the
// stage tabs, a bulk change or a project's archive. A booking archived that never passed approval (no approved request
// of its own, and not kept as past Confirmed: `passed`) is still before Confirmed for the rule, so bringing it back to
// Confirmed or past it asks, and it is put back to Archived until approved.
const FREE = 'Archived';
// …only once every device of the team runs this build (VALUE_READS, space.js valuesReady): the build before lets a booking
// out of Archived to any later stage without asking, and records that arrive are never gated, so until then moving a
// booking to Archived asks as every stage past Confirmed does.
const free = (T, to) => to === FREE && !!T.valuesReady;
const passed = b => !!b && (b.approval === 'kept' || (!!b.approval && !!byId(b.approval) && byId(b.approval).ref === b.id && stateNow(b.approval) === 'approved'));
// The stage a booking moves from, as the rule sees it: Archived without approval counts as before Confirmed.
const fromBefore = old => { const was = old ? old.status || '' : ''; return BEFORE.includes(was) || (was === FREE && !passed(old)); };
const fromAfter = old => { const was = old ? old.status || '' : ''; return AFTER.includes(was) && !(was === FREE && !passed(old)); };
const nameOf = (T, mid) => { const m = T.member(mid); return (m && (m.name || m.email)) || 'Someone'; };
export const WHAT_WORDS = { confirm: 'A booking moving to Confirmed', timeoff: 'Time off', costs: 'A booking whose costs are above an amount', gear: 'Checking out equipment marked “needs approval”' };
// Team Budget's (track tb2): kept in team:main approve.more, which an older Vdex lets through unread; each is decided only
// by one who holds Money (what it is about is money), a department's budget by its lead (with Money) or, with none, an admin.
export const MORE_WORDS = { overbudget: 'A shoot going over its budget', claim: 'Expense claims', 'gear-buy': 'Buying gear from the wish list', dept: 'Department budgets (by the department’s lead)' };
const MONEY_WHAT = TB.approve;
const holdsMoney = m => !!m && m.state !== 'gone' && (m.role === 'admin' || (m.role === 'member' && Array.isArray(m.pages) && m.pages.includes('money')));

/* ---------------------------------------------------- the rule ---------------------------------------------------- */
// The team's rule → { who: 'admin' | 'lead', what: [...], since }; what: [] when nothing needs approval.
export function rule(T) {
  const a = (bodyOf(T._, 'team:main') || {}).approve;
  return isObj(a) ? { who: APPROVE.who.includes(a.who) ? a.who : 'admin', what: Array.isArray(a.what) ? a.what.filter(w => APPROVE.what.includes(w)) : [], more: Array.isArray(a.more) ? a.more.filter(w => TB.approve.includes(w)) : [], since: Number(a.since) || 0 } : { who: 'admin', what: [], more: [], since: 0 };
}
export const needs = (T, what) => rule(T).what.includes(what) || rule(T).more.includes(what);
// The amount above which a booking's costs need approval: only on a device holding Money (null elsewhere, or none set).
export const amount = T => { if (!T.can('money')) return null; const n = Number((store.db.billing || {}).approveOver); return Number.isFinite(n) && n > 0 ? n : null; };
// A booking's costs (its budget lines, hires, rentals and licences), as a device holding Money has them.
export function costsOf(b) {
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const budget = b.budget && Array.isArray(b.budget.lines) ? b.budget.lines.reduce((s, l) => s + num(l.qty || 1) * num(l.rate), 0) : 0;
  const hires = (b.hires || []).reduce((s, r) => s + num(r.rate) * (r.rateUnit === 'day' || !r.rateUnit ? Math.max(1, num(r.days) || 1) : 1), 0);
  return budget + hires + (b.rentals || []).reduce((s, r) => s + num(r.cost), 0) + (b.licences || []).reduce((s, r) => s + num(r.cost), 0);
}

/* ---------------------------------------------------- requests ---------------------------------------------------- */
export const list = () => (Array.isArray(store.db.approvals) ? store.db.approvals.filter(a => isObj(a) && typeof a.id === 'string') : []);
export const byId = id => list().find(a => a.id === id) || null;
const admins = T => T.members().filter(m => m.role === 'admin' && m.state !== 'gone').map(m => m.mid);
const leadOf = (T, dept) => { const d = (T.depts ? T.depts() : []).find(x => x.id === dept); return d && typeof d.lead === 'string' ? d.lead : ''; };
// May the member `mid` (role `role` when they signed) decide request `a`? An admin; the department's lead when the rule says
// so. Not their own request, unless they are the only admin (`self`: true then; `n`: the number of admins as they signed).
export function mayDecide(T, a, mid, role, n = admins(T).length) {
  const r = rule(T), isAdmin = role === 'admin', money = MONEY_WHAT.includes(a.what), m = T.member(mid);
  let lead = r.who === 'lead' && a.dept && leadOf(T, a.dept) === mid;
  if (money) {   // (Team Budget: only one who holds Money; a department's budget by its lead, or an admin where it has none with Money or the lead asked)
    if (!isAdmin && !(role === 'member' && holdsMoney(m))) return { ok: false };
    if (a.what === 'dept') { const l = leadOf(T, a.ref), lm = l ? T.member(l) : null, theirs = !!l && holdsMoney(lm) && l !== a.mid; lead = theirs && l === mid; if (theirs && !lead) return { ok: false }; if (!lead && !isAdmin) return { ok: false }; }   // (a lead who set it themselves does not decide it: another admin does)
  }
  if (!isAdmin && !lead) return { ok: false };
  if (mid === a.mid) return n === 1 && isAdmin ? { ok: true, self: true } : { ok: false, own: true };
  return { ok: true };
}
// What a request is about, as every step of it signs it (B4b review): a step made for one booking, stage, kind,
// department or asker does not check for another.
export const subOf = a => ({ what: String(a.what || ''), ref: String(a.ref || ''), want: String(a.want || ''), dept: typeof a.dept === 'string' ? a.dept : null, mid: String(a.mid || '') });
const subKey = a => JSON.stringify(subOf(a));
// The state of a request from its steps that check → { state: 'waiting' | 'approved' | 'declined' | 'withdrawn' | 'bad', steps: [{ ...step, who, ok }] }.
// Steps count in the order they were added (B4b review: not by the signer's own clock, so a step dated earlier cannot
// come before the first decision), none naming a head or a time before the ask. A decision counts from one who may
// decide as they signed (their role and the number of admins at the head they name) and who still may now.
const checked = new Map(), roleNow = (T, mid) => { const m = T.members().find(p => p.mid === mid); return m && m.state !== 'gone' ? m.role : null; };
// `less`: a member taken for no admin (nor lead) already, about to stop being one (carry()).
export async function stateOf(T, a, less = '') {
  const steps = (Array.isArray(a.steps) ? a.steps : []).filter(isObj), out = [], sub = subOf(a);
  let state = 'bad', ask = null;
  for (const s of steps) {
    const key = a.id + '|' + subKey(a) + '|' + JSON.stringify(s);   // (the whole step and what it is about: one changed after it was signed is checked again)
    let by = checked.get(key); if (by === undefined) { by = await T.apprCheck(a.id, s, sub); checked.set(key, by); }
    const shown = { ...s, who: by ? nameOf(T, by.mid) : 'Not confirmed', ok: !!by };
    out.push(shown); if (!by) continue;
    if (state === 'bad') { if (s.op === 'ask' && by.mid === a.mid) { state = 'waiting'; ask = s; } continue; }
    if (state !== 'waiting' || !(Number(s.hn) >= Number(ask.hn)) || !(Number(s.at) >= Number(ask.at))) continue;
    if (s.op === 'withdraw' && by.mid === a.mid) state = 'withdrawn';
    else if ((s.op === 'yes' || s.op === 'no') && mayDecide(T, a, by.mid, by.role, by.admins).ok && by.mid !== less && mayDecide(T, a, by.mid, roleNow(T, by.mid), by.admins).ok) state = s.op === 'yes' ? 'approved' : 'declined';
  }
  if (checked.size > 5000) checked.clear();
  return { state, steps: out };
}
const write = (rec) => store.update(d => { const l = Array.isArray(d.approvals) ? d.approvals : (d.approvals = []); const i = l.findIndex(x => x && x.id === rec.id); if (i >= 0) l[i] = rec; else l.push(rec); });
// A new request, its first step signed: → the request.
export async function ask(T, { what, ref, want = '', from = '', about = '' }) {
  if (!T.apprReady) throw new Error('Not every device in the team has the newest Vdex yet.');
  if (MONEY_WHAT.includes(what) && !T.budgetReady) throw new Error('Not every device in the team has the newest Vdex yet.');   // (an older Vdex would refuse it)
  const me = T.member(T.me.mid) || {}, id = newId(), dept = Array.isArray(me.depts) && me.depts.length ? me.depts[0] : null;
  const step = await T.apprSign(id, { id: newId(), op: 'ask', at: Date.now(), note: '' }, subOf({ what, ref, want, dept, mid: T.me.mid }));
  const rec = { id, what, ref, mid: T.me.mid, dept, want, from, about, steps: [step], updatedAt: Date.now() };
  write(rec); return rec;
}
// Approve ('yes'), decline ('no') or withdraw: one more signed step.
export async function decide(T, a, op, note = '') {
  const rec = await add(T, byId(a.id) || a, op, note); await refresh(T); return rec;
}
async function add(T, cur, op, note, still = () => true) {
  const step = await T.apprSign(cur.id, { id: newId(), op, at: Date.now(), note: String(note || '').slice(0, APPROVE.note) }, subOf(cur)); if (!still()) return null;
  const was = Array.isArray(cur.steps) ? cur.steps : [], rec = { ...cur, steps: was.length + 1 > APPROVE.steps ? [was[0], ...was.slice(2 - APPROVE.steps), step] : [...was, step], updatedAt: Date.now() };   // (the ask is always kept)
  write(rec); return rec;
}

/* ------------------------------------------------- the state of all ------------------------------------------------- */
// Works out every request's state, keeps it for the pages (T._.apprState, T._.apprRule), raises a notice on an
// approver's device for each request waiting for them, and once a booking's request is approved puts the booking at the
// stage asked for (the device of the approver or of the one who asked, whichever may write the booking).
let states = new Map();
// (worked out for the request as it was then: one that names something else since is not known until worked out again)
export const stateNow = id => { const s = states.get(id), a = s && byId(id); return s && a && s.sub === subKey(a) ? s.state : ''; };
// A request once decided stays decided on this device (B4b review): a lead changed, the rule's "who approves" changed or
// a role changed later does not turn an approval back into "waiting". Kept with the device's own team data.
let done = null;
const doneOf = async T => { if (done && done.tid === T.id) return done; let v = null; try { v = await T._.db.get('meta', 'apprDone'); } catch { v = null; } done = { tid: T.id, map: new Map(Array.isArray(v) ? v : []) }; return done; };
// A decision counts only while whoever made it may still decide (stateOf), so that nobody can date one back from after they
// stopped being an admin. What an admin decided while they were one stands all the same: an admin's device that saw it
// then (apprDone) signs it again as its own, for every device that looks only later. Asked at each look, and with `out`
// just before that member stops being an admin (space.js: Stop being admin, Remove, and the heir's Accept).
const carried = new Set();
export async function carry(T, out = '') {
  if (!T.can('admin') || T.me.mid === out) return;
  const d = await doneOf(T);
  for (const a of list()) {
    const f = d.map.get(a.id); if (!f || f.sub !== subKey(a) || !['approved', 'declined'].includes(f.state) || carried.has(a.id) || !mayDecide(T, a, T.me.mid, 'admin').ok || !T.can('edit')) continue;
    const { state, steps } = await stateOf(T, a, out); if (state !== 'waiting' || carried.has(a.id)) continue;
    carried.add(a.id); const op = f.state === 'approved' ? 'yes' : 'no', by = steps.find(s => s.ok && s.op === op);
    if (!(await add(T, byId(a.id) || a, op, by ? `Kept: ${by.who} had decided this.` : 'Kept as decided before.', () => store.db === T.db))) { carried.delete(a.id); return; }   // (the person's own Vdex came on show meanwhile: nothing of the team is written there, and it is done at the next look)
  }
}
export async function refresh(T) {
  T._.apprCarry = async out => { await refresh(T); await carry(T, out); };
  const next = new Map(), d = await doneOf(T); let grew = false;
  for (const a of list()) {
    const s = { ...(await stateOf(T, a)), sub: subKey(a) }, f = d.map.get(a.id);
    if (f && f.sub === s.sub && s.state === 'waiting') s.state = f.state;
    else if (!f && ['approved', 'declined', 'withdrawn'].includes(s.state)) { d.map.set(a.id, { state: s.state, sub: s.sub }); grew = true; }
    next.set(a.id, s);
  }
  if (grew) { const keep = new Set(list().map(a => a.id)); for (const id of d.map.keys()) if (!keep.has(id)) d.map.delete(id); try { await T._.db.put('meta', 'apprDone', [...d.map]); } catch { /* kept for this visit */ } }
  states = next; await carry(T).catch(e => console.warn('org:', e)); T._.apprState = stateNow; T._.apprRule = what => needs(T, what); T._.apprGate = (rec, old) => gate(T, rec, old); T._.apprHeld = (rec, old) => held(T, rec, old);
  for (const a of list()) {
    const st = stateNow(a.id);
    if (st === 'waiting' && mayDecide(T, a, T.me.mid, T.me.role).ok && T._.sync && T._.sync.notice) T._.sync.notice({ id: 'appr:' + a.id, kind: 'approval', text: `${nameOf(T, a.mid)} asks for approval: ${aboutWords(T, a)}. Open the Team page to approve or decline.` });
    if (st === 'approved' && (a.what === 'confirm' || a.what === 'costs')) {
      const b = (store.db.bookings || []).find(x => x && x.id === a.ref);
      if (b && b.approval === a.id && b.status !== a.want && (BEFORE.includes(b.status || '') || (b.status === FREE && a.from === FREE)) && T.can('bookings') && T.can('edit') && (T.me.role === 'admin' || T.me.role === 'member')) store.update(d => { const x = d.bookings.find(y => y.id === a.ref); if (x) { x.status = a.want; x.updatedAt = Date.now(); } });
    }
  }
  // A 'kept' an older Vdex left on a booking it put back before Confirmed goes (B4b review), by a device that may write it.
  if (T.can('bookings') && T.can('edit') && (T.me.role === 'admin' || T.me.role === 'member') && (store.db.bookings || []).some(b => b && b.approval === 'kept' && !AFTER.includes(b.status))) store.update(d => { for (const b of d.bookings || []) if (b && b.approval === 'kept' && !AFTER.includes(b.status)) { delete b.approval; b.updatedAt = Date.now(); } });
  return states;
}
export function aboutWords(T, a) {
  if (MONEY_WHAT.includes(a.what)) return moreWords(T, a);
  if (a.what === 'timeoff') { const rec = (store.db.availability || []).find(r => r && r.id === a.mid), s = rec && Array.isArray(rec.days) ? rec.days.filter(x => x && (x.id === a.ref || x.ask === a.id)) : []; return 'time off' + (s.length ? ' ' + s.map(x => fmtShort(x.from) + (x.to && x.to !== x.from ? ' – ' + fmtShort(x.to) : '')).join(', ') : ''); }   // (every part of it: a day in the middle may since have been set to something else)
  const b = (store.db.bookings || []).find(x => x && x.id === a.ref);
  return (b ? '“' + (b.title || 'A booking') + '” (' + fmtShort(b.date) + ')' : 'a booking') + ' to ' + (a.want || 'Confirmed') + (b && amount(T) !== null && needs(T, 'costs') && costsOf(b) > amount(T) ? ', its costs above the amount' : '') + (a.about === 'older' ? ' (set by an older Vdex)' : '');
}

// What a Team Budget request is about, in words (no amount: the claim's own card shows it, to those who read it).
function moreWords(T, a) {
  if (a.what === 'claim') { const w = T._.claimWords && T._.claimWords.get(a.ref); return w || 'an expense claim'; }
  if (a.what === 'gear-buy') { const g = (store.db.gearWishes || []).find(x => x && x.id === a.ref); return 'buying ' + (g ? '“' + g.name + '”' : 'gear from the wish list'); }
  if (a.what === 'dept') { const d = (T.depts ? T.depts() : []).find(x => x.id === a.ref); return 'the budget of ' + (d ? d.name : 'a department'); }
  const b = (store.db.bookings || []).find(x => x && x.id === a.ref);
  return (b ? '“' + (b.title || 'A booking') + '” (' + fmtShort(b.date) + ')' : 'a shoot') + ' going over its budget';
}

/* --------------------------------------------- the booking editor's Save --------------------------------------------- */
// A booking moving from before Confirmed to Confirmed or past it, where the rule asks for it (or its costs are above the
// amount): a sheet (Ask for approval, Change it) → true; nothing to ask → false. Asked: the booking is saved at its stage
// before, naming the request (booking.approval), and the request goes to the approvers.
export function beforeSave(T, v, was, go, back) {
  const from = was ? was.status || '' : '', to = v.status || '';
  if (free(T, to) || !AFTER.includes(to) || !fromBefore(was)) return false;   // (Archived never asks, once every device runs this build)
  const over = needs(T, 'costs') && amount(T) !== null && costsOf({ ...(was || {}), ...v }) > amount(T);
  if (!needs(T, 'confirm') && !over) return false;
  if (was && was.approval && stateNow(was.approval) === 'approved' && byId(was.approval) && byId(was.approval).want === to) return false;   // (approved already)
  let done = false;
  const step = fn => () => { if (done) return; done = true; s.close(); fn(); };
  const s = sheet('Needs approval', h('div', { class: 'stack org-appr-ask' },
    h('p', null, over && !needs(T, 'confirm') ? `This booking’s costs are above the amount your team set, so moving it to ${to} needs approval.` : `Moving a booking to ${to} needs approval in your team.`),
    h('p', null, `Your other changes are saved now. The booking stays at ${from || 'Enquiry'} until it is approved.`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', 'data-appr': 'ask', onclick: step(async () => {
        try {
          const id = v.id || (v.id = uid());
          const a = await ask(T, { what: 'confirm', ref: id, want: to, from: from || 'Enquiry' });   // (no sign of costs: everyone with the team's key reads it; a device with Money says why, aboutWords)
          v.status = from || 'Enquiry'; v.approval = a.id; go(); toast('Asked for approval.');
        } catch (e) { toast(e.message || 'Could not ask for approval.'); }
      }) }, 'Ask for approval'),
      h('button', { class: 'btn ghost', type: 'button', 'data-appr': 'back', onclick: step(back) }, 'Change it'))));
  return true;
}
// A booking at Confirmed (or past it) that names no request while the rule asks for one: an older Vdex set it (it does
// not know approvals). Every newer device keeps the rule: bookings already past Confirmed when it was set are marked
// `approval: 'kept'` by the admin's device that set it, and one moved there since names its approved request. → true.
// (B4b review) One that names a request this device does not have, or one approved for another booking, is shown too;
// a booking an older Vdex put back before Confirmed loses its 'kept' on the next newer device that may write it (refresh).
// Costs above the amount (B4b review): kept to on a device holding Money however the booking moves (gate), and shown
// there when a device without Money (which cannot tell) moved it.
const overOf = (T, b) => needs(T, 'costs') && amount(T) !== null && costsOf(b) > amount(T);
const gated = (T, b) => needs(T, 'confirm') || overOf(T, b);
export function unapproved(T, b) {
  if (!b || b.status === FREE || !AFTER.includes(b.status) || !gated(T, b)) return false;   // (archived: needs no approval)
  if (b.approval === 'kept') return false;
  const a = b.approval ? byId(b.approval) : null;
  return !a || a.ref !== b.id || stateNow(a.id) !== 'approved';
}
// What every newer device does to a booking it is about to write while the rule asks for approval (space.js changed(),
// through T._.apprGate): moved from before Confirmed to Confirmed or past it without an approved request for that stage,
// it is put back at its stage before; one that was past Confirmed already keeps what it named (and one that named nothing
// stays so: only keepAll, when the rule is first set, and an approver's Keep it mark one, B4b review). One before
// Confirmed loses a 'kept' an older Vdex left on it. → the booking as it must be written, or null when it is right.
function gate(T, rec, old) {
  if (rec && rec.approval === 'kept' && !AFTER.includes(rec.status)) { const { approval: _k, ...rest } = rec; return rest; }
  if (!rec || !AFTER.includes(rec.status) || !gated(T, rec)) return null;
  const was = old ? old.status || '' : '';
  // Archived never asks. One archived from past Confirmed is marked kept, so an approval it named is not carried out
  // again on it (refresh) and it may come back freely.
  if (rec.status === FREE && fromAfter(old) && rec.approval !== 'kept') return { ...rec, approval: 'kept' };
  if (free(T, rec.status) || fromAfter(old)) return rec.approval || !(old && old.approval) ? null : { ...rec, approval: old.approval };
  if (!held(T, rec, old)) return null;
  if (!told) { told = true; setTimeout(() => { told = false; }, 4000); toast(`Moving a booking to ${rec.status} needs approval: Edit the booking to ask for it.`); }
  return { ...rec, status: (BEFORE.includes(was) || was === FREE) && was ? was : 'Enquiry' };
}
let told = false;
// Would gate() put this booking back (moved from before Confirmed to Confirmed or past it, with no approved request for
// that stage)? Asked by a bulk change and a project's archive (js/org/bulk.js, through T._.apprHeld) before they write,
// so such a booking is reported left alone ("needs approval") rather than done and then silently put back.
function held(T, rec, old) {
  if (!rec || free(T, rec.status) || !AFTER.includes(rec.status) || !gated(T, rec)) return false;   // (Archived never needs approval, once every device runs this build)
  if (fromAfter(old)) return false;
  const a = rec.approval && rec.approval !== 'kept' ? byId(rec.approval) : null;
  return !(a && stateNow(a.id) === 'approved' && a.ref === rec.id && a.want === rec.status);
}
// Bookings already past Confirmed when the rule is first set: marked 'kept', so only what an older Vdex does later shows.
export function keepAll() {
  store.update(d => { for (const b of d.bookings || []) if (b && AFTER.includes(b.status) && !b.approval) { b.approval = 'kept'; b.updatedAt = Date.now(); } });
}
// Time off a person asks for, where the rule needs approval for it: each new span of time off gets its request (their
// own spans only; an admin marking someone's days decides them as they mark them). → the list with `ask` set.
export async function offAsks(T, mid, spans) {
  if (!needs(T, 'timeoff') || mid !== T.me.mid) return spans;
  const out = [];
  for (const s of spans) { if (s.kind === 'off' && !s.ask) { const a = await ask(T, { what: 'timeoff', ref: s.id }); out.push({ ...s, ask: a.id }); } else out.push(s); }
  return out;
}

/* ---------------------------------------------------- on screen ---------------------------------------------------- */
// The line on a booking's page: waiting for approval, declined, or set by an older Vdex without one.
export function line(T, b) {
  if (unapproved(T, b)) return h('p', { class: 'warn small org-appr-line', role: 'note' }, `Set to ${b.status} without approval (${whyWords(T)}). An approver can keep it or put it back on the Team page.`);
  const a = b && b.approval ? byId(b.approval) : null; if (!a) return null;
  const st = stateNow(a.id);
  if (st === 'waiting') return h('p', { class: 'pill org-appr-line', role: 'status' }, `Waiting for approval: ${a.want || 'Confirmed'}`);
  if (st === 'declined') return h('p', { class: 'muted small org-appr-line', role: 'status' }, `Not approved: it stays at ${b.status || 'its stage'}.`);
  return null;
}
// Why a booking was set without approval: an older Vdex, or (costs only) a device that cannot see costs.
const whyWords = T => (needs(T, 'confirm') ? 'by a Vdex that does not know approvals' : 'its costs are above your team’s amount, and it was moved where costs cannot be seen');
// What waits for this device's member to decide → [request].
export const forMe = T => list().filter(a => stateNow(a.id) === 'waiting' && mayDecide(T, a, T.me.mid, T.me.role).ok);
// For the Team page: how many wait for this member (their closed group says so), and whether there is a card to show.
export const waitingN = T => forMe(T).length + flagged(T).length;
export const inUse = T => { const r = rule(T); return !!(r.what.length || r.more.length || list().length || T.can('admin')); };
const flagged = T => (T.can('admin') ? (store.db.bookings || []).filter(b => unapproved(T, b)) : []);

export function card(el, T) {
  css('avail');
  let open = false;
  const draw = async () => {
    await refresh(T);
    const r = rule(T), mine = list().filter(a => a.mid === T.me.mid).slice(-20).reverse(), wait = forMe(T), older = flagged(T);
    const n = wait.length + older.length;
    if (!inUse(T)) { el.replaceChildren(); return; }
    el.replaceChildren(h('section', { class: 'card org-card org-appr', 'aria-labelledby': 'org-appr-h' },
      h('h2', { id: 'org-appr-h' }, 'Approvals', n ? h('span', { class: 'chip-n org-appr-n', role: 'img', 'aria-label': `${n} waiting for you` }, String(n)) : null),
      h('p', { class: 'muted small' }, r.what.length || r.more.length ? 'Needs approval: ' + [...r.what.map(w => WHAT_WORDS[w]), ...r.more.map(w => MORE_WORDS[w])].map(w => w.toLowerCase()).join('; ') + '. Approved by ' + (r.who === 'lead' ? 'the department’s lead (or an admin).' : 'any admin.') : 'Nothing needs approval in this team.'),
      wait.length ? h('ul', { class: 'org-appr-list' }, wait.map(a => h('li', null,
        h('span', null, h('strong', null, nameOf(T, a.mid)), ' asks: ', aboutWords(T, a), mayDecide(T, a, T.me.mid, T.me.role).self ? h('span', { class: 'muted small' }, ' (your own request: you are the only admin, so you may approve it)') : null),
        h('span', { class: 'actions' },
          h('button', { class: 'btn primary small', type: 'button', 'data-appr-yes': a.id, onclick: () => decideSheet(T, a, 'yes') }, 'Approve'),
          h('button', { class: 'btn ghost small', type: 'button', 'data-appr-no': a.id, onclick: () => decideSheet(T, a, 'no') }, 'Decline'))))) : h('p', { class: 'muted' }, 'Nothing waits for you.'),
      older.length ? h('div', null, h('h3', null, 'Set without approval'), h('ul', { class: 'org-appr-list' }, older.map(b => h('li', null,
        h('span', null, '“' + (b.title || 'A booking') + '” was set to ' + b.status + ' without approval (' + whyWords(T) + ').'),
        h('span', { class: 'actions' },
          h('button', { class: 'btn ghost small', type: 'button', 'data-appr-keep': b.id, onclick: () => keepOlder(T, b) }, 'Keep it'),
          h('button', { class: 'btn ghost small', type: 'button', 'data-appr-back': b.id, onclick: () => { store.update(d => { const x = d.bookings.find(y => y.id === b.id); if (x) { x.status = 'Quoted'; x.updatedAt = Date.now(); } }); toast('Put back to Quoted.'); } }, 'Put it back')))))) : null,
      mine.length ? h('div', null, h('h3', null, 'Your requests'), h('ul', { class: 'org-appr-list' }, mine.map(a => h('li', null,
        h('span', null, aboutWords(T, a), ': ', h('strong', null, stateWords(stateNow(a.id)))),
        h('span', { class: 'actions' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => history(T, a) }, 'History'),
          stateNow(a.id) === 'waiting' ? h('button', { class: 'btn ghost small', type: 'button', 'data-appr-withdraw': a.id, onclick: async () => { await decide(T, a, 'withdraw'); toast('Withdrawn.'); } }, 'Withdraw') : null))))) : null,
      T.can('admin') ? h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-appr-settings': '', 'aria-expanded': String(open), onclick: () => { open = !open; draw(); } }, open ? 'Hide settings' : 'What needs approval…')) : null,
      T.can('admin') && open ? settings(T) : null));
  };
  draw();
  const again = () => { if (el.isConnected) draw(); };
  const offs = [T.on('change', again), T.on('sync', again)];
  return () => offs.forEach(o => { try { o(); } catch { /* gone */ } });
}
const stateWords = st => ({ waiting: 'waiting', approved: 'approved', declined: 'declined', withdrawn: 'withdrawn', bad: 'not confirmed' }[st] || st);
async function keepOlder(T, b) {
  const a = await ask(T, { what: 'confirm', ref: b.id, want: b.status, from: 'Quoted', about: 'older' });
  await decide(T, a, 'yes', 'Kept as set by an older Vdex');
  store.update(d => { const x = d.bookings.find(y => y.id === b.id); if (x) x.approval = a.id; });
  toast('Kept.');
}
function decideSheet(T, a, op) {
  const note = h('textarea', { id: 'org-appr-note', rows: 3, maxlength: APPROVE.note });
  const s = sheet(op === 'yes' ? 'Approve' : 'Decline', h('form', { class: 'stack org-appr-decide', onsubmit: async e => {
    e.preventDefault();
    try { await decide(T, a, op, note.value.trim()); s.close(); toast(op === 'yes' ? 'Approved.' : 'Declined.'); announce(op === 'yes' ? 'Approved' : 'Declined'); } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    h('p', null, nameOf(T, a.mid) + ' asks: ' + aboutWords(T, a) + '.'),
    h('div', { class: 'field' }, h('label', { for: 'org-appr-note' }, 'A note (optional)'), note),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-appr-done': '' }, op === 'yes' ? 'Approve' : 'Decline'))));
}
async function history(T, a) {
  const st = await stateOf(T, a), OP = { ask: 'asked', yes: 'approved', no: 'declined', withdraw: 'withdrew' };
  sheet('History', h('ul', { class: 'org-appr-list' }, st.steps.map(s => h('li', null, `${s.who} ${OP[s.op] || s.op}, ${new Date(Number(s.at) || 0).toLocaleString()}${s.note ? ': “' + s.note + '”' : ''}${s.ok ? '' : ' (not confirmed)'}`))));
}
function settings(T) {
  const r = rule(T), ds = T.depts ? T.depts() : [], people = T.members().filter(m => m.state !== 'gone' && (m.role === 'admin' || m.role === 'member'));
  const box = w => h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-appr-what': w, checked: r.what.includes(w), disabled: w === 'gear' }), h('span', null, WHAT_WORDS[w], w === 'gear' ? h('em', null, ' (not yet)') : ''));
  const amt = T.can('money') ? h('div', { class: 'field' }, h('label', { for: 'org-appr-amount' }, 'Costs above (your currency)'), h('input', { id: 'org-appr-amount', type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: amount(T) ?? '' })) : null;
  const form = h('form', { class: 'stack org-appr-settings', onsubmit: async e => {
    e.preventDefault();
    try {
      const what = [...form.querySelectorAll('[data-appr-what]')].filter(x => x.checked).map(x => x.dataset.apprWhat), who = form.querySelector('#org-appr-who').value;
      // (Team Budget's boxes are shown only once every device reads them: a form built without them leaves that rule as it is,
      // even if every device became ready while it was open)
      const mb = form.querySelectorAll('[data-appr-more]'), more = mb.length ? [...mb].filter(x => x.checked).map(x => x.dataset.apprMore) : undefined;
      const was = rule(T);
      await T.admin.approve({ who, what, more });
      if ((what.includes('confirm') && !was.what.includes('confirm')) || (what.includes('costs') && !was.what.includes('costs'))) keepAll();
      await refresh(T);
      if (amt) { const n = Number(form.querySelector('#org-appr-amount').value); store.update(d => { d.billing = { ...(d.billing || {}), approveOver: Number.isFinite(n) && n > 0 ? n : '', updatedAt: Date.now() }; }); }
      if (ds.length) { const leads = Object.fromEntries([...form.querySelectorAll('[data-appr-lead]')].map(x => [x.dataset.apprLead, x.value])); await T.admin.depts(ds.map(d => ({ ...d, lead: leads[d.id] || null }))); }
      toast('Saved.');
    } catch (err) { toast(err.message || 'Could not save.'); }
  } },
    h('fieldset', null, h('legend', null, 'What needs approval'), APPROVE.what.map(box),
      T.budgetReady ? TB.approve.map(w => h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-appr-more': w, checked: r.more.includes(w) }), h('span', null, MORE_WORDS[w]))) : null),
    T.budgetReady ? h('p', { class: 'muted small' }, 'Over-budget shoots, expense claims, gear to buy and department budgets are decided only by those with the Money page.') : null,
    h('p', { class: 'muted small' }, 'While anything needs approval, a device on an older Vdex can still read and chat, but cannot change anything in the team until it is updated.'), // (the server's floor, §15.15)
    amt,
    h('div', { class: 'field' }, h('label', { for: 'org-appr-who' }, 'Who approves'), h('select', { id: 'org-appr-who' }, [['admin', 'Any admin'], ['lead', 'The department’s lead (or an admin)']].map(([v, w]) => h('option', { value: v, selected: v === r.who }, w)))),
    ds.length ? h('fieldset', null, h('legend', null, 'Department leads'), ds.map(d => h('div', { class: 'field' }, h('label', { for: 'org-appr-lead-' + d.id }, d.name), h('select', { id: 'org-appr-lead-' + d.id, 'data-appr-lead': d.id }, h('option', { value: '' }, 'No lead'), people.map(m => h('option', { value: m.mid, selected: d.lead === m.mid }, m.name || m.email)))))) : null,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit', 'data-appr-save': '' }, 'Save')));
  return form;
}
