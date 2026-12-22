// Vdex for Organisations, the server: paying for a team (docs/organisations-design.md §12). Two Stripe Payment Links
// sell it: the base subscription (the admin and 10 seats, a year), and extra seats (a subscription of its own for each
// purchase). The server reads Stripe with a restricted key of its own, and writes one thing only: it cancels a
// subscription, at once, in two cases: every subscription of a team that is being deleted (by its admin, or by a
// deadline), before the team's data goes; and a subscription that pays for nothing (it came for a team that is gone,
// under a ticket that had paid already or was never good, or as a second base beside one that runs on). It never
// refunds: what a buyer should have back goes on a list the owner's tools show (the Meter keeps it), and the owner
// refunds by hand.
//
//   ORG_BUY_URL, ORG_SEATS_URL   the two Payment Links' addresses (https://buy.stripe.com/…)
//   ORG_PAYMENT_LINKS            base=plink_…,seats=plink_…: only payments made through these count
//   ORG_ENT_URL                  the Enterprise Payment Link's address (B6), with ent=plink_… in ORG_PAYMENT_LINKS: while
//                                either is missing Enterprise is not on sale
//   ORG_STRIPE_SECRET_KEY        a restricted key: Checkout Sessions: Read, Invoices: Read, Subscriptions: Write (to
//                                read them, and for the one cancellation above; if Stripe refuses that, the server
//                                goes on as if it could only read, and says so to the owner and in its emails)
//   ORG_STRIPE_WEBHOOK_SECRET    the signing secret (whsec_…) of the endpoint /org/stripe-webhook
// The endpoint is sent these events, as snapshots: checkout.session.completed, checkout.session.async_payment_succeeded,
// invoice.paid, invoice.payment_failed, customer.subscription.updated, customer.subscription.deleted, charge.refunded,
// charge.dispute.created, charge.dispute.updated, charge.dispute.funds_withdrawn, charge.dispute.funds_reinstated,
// charge.dispute.closed. And in Stripe's Dashboard, Billing, Revenue recovery, "if all retries for a payment fail" is
// set to cancel the subscription (were it left past due, the server would still stop counting it: lateGrace below).
// Their values are written nowhere in the repository. While any is unset nothing can be bought: the price and the buy
// routes answer not-ready, and every team stays as it is (on its trial, or as Stripe last said).
//
// How a payment reaches a team (§12.3, SEC-09):
//   1. the admin's Vdex asks POST /org/t/:t/buy for a ticket: signed, good for 10 minutes, its id kept by the team;
//   2. GET /org/buy?p=<ticket> marks the id as used and sends the browser on to the Payment Link with
//      client_reference_id=<team id><ticket id> (Stripe takes letters, digits, dashes and underscores there, and drops
//      anything else without a word, so there is no separator: a team id is always 24 characters);
//   3. Stripe's checkout.session.completed reaches the webhook. The team reads the Checkout Session back from Stripe,
//      and counts it only if it came through one of the two links, names this team and a ticket this team issued and
//      saw used not more than 48 hours before the session was made, and that ticket has paid for nothing else.
// After that every event is only a nudge. The team asks Stripe for the subscription itself and believes what Stripe
// answers, so events late, twice, out of order or missing end in the state Stripe's own subscription shows. Stripe is
// always asked outside the team's queue, and the queue entered only to keep the answer, so a slow Stripe holds up
// nobody's writes; an answer older than one already kept is dropped. Two
// things have no subscription to ask: a refund in full and a dispute. They are kept as marks against the invoice
// they undo (a refund for good; a dispute until it is won), and a mark only ever moves one way, so their order
// changes nothing either.
//
// What a team keeps (its own storage, key `bill`): its trial's end, each subscription as Stripe last showed it, the
// marks, and the days that follow (read-only since, the deletion day, more members than seats since). The state a
// device is shown is worked out from those and the clock each time it is asked (view()).
import { BILLING, LIMITS, filesQuota, textQuota, ADDON, isAddon, ENTERPRISE, isEnt } from '../../js/org/proto.js';
import { withTax } from '../../js/tax.js';
import { now, DAY, conf, limit, reply, no, refuse, ready, same, meter, team as inTeam, signTicket, readTicket, randomId, untilTomorrow } from './secrets.mjs';
import { readText, readJson } from './router.mjs';
import { plainPage, send } from './mail.mjs';
import { noticeMail } from './notices.mjs';

const HOUR = 3600e3, MIN = 60e3;
// The API version every read asks for, so an answer's shape does not follow the account's own setting. From this
// version on a subscription's period is on its items, an invoice names its subscription under `parent`, and a payment
// finds its invoice through /v1/invoice_payments (a charge and a payment intent no longer name one).
const STRIPE_VERSION = '2025-03-31.basil';
export const PAYING = ['active', 'trialing', 'past_due']; // Stripe's states in which a subscription is still being paid for
// …and those in which it counts for its team. A Stripe-side trial is money not yet paid: Vdex's Payment Links have none
// (docs/organisations.md, the switch-on steps), and one that has counts only once its first invoice is paid.
const COUNTS = ['active', 'past_due'];
export const OVER = ['canceled', 'incomplete_expired'];   // …and those it never comes back from
const TICKET_KEPT = 5 * DAY;                       // a used ticket's row outlives Stripe's three days of sending an event again
const CLAIM_AFTER = 5 * MIN;                       // how long after a ticket's use, with no payment yet, the team asks Stripe itself
export const HOLD = DAY + MIN;                     // how long a purchase begun before the deletion day holds the deletion: Stripe keeps a checkout page open for 24 hours
const MISSING_DAYS = 7;                            // how long Stripe must show nothing of a subscription before it is taken as ended
// A subscription whose payment is failing counts as paid for this long after the last period that was paid (Stripe's
// longest retry schedule fits inside). (BILLING.lateGraceDays in the design: proto.js is frozen and has no such name.)
export const lateGrace = () => limit('lateGraceDays', 30) * DAY;
// A deadline an email names as a date D (UTC) takes effect at 12:00 UTC on D + 1, so it is after D everywhere on
// earth: the time worked out, moved to that hour; and a deadline moved on by a stop, to that hour again.
export const dayAfter = x => Math.floor(x / DAY) * DAY + 36 * HOUR;
export const moved = (d, by) => (d && by > 0 ? dayAfter(d - 12 * HOUR - 1 + by) : d);
const SUB = /^sub_[A-Za-z0-9]{6,250}$/;
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const idOf = v => (typeof v === 'string' ? v : v && typeof v.id === 'string' ? v.id : '');
const rows = (team, q, ...a) => [...team.sql.exec(q, ...a)];

/* ------------------------------------------------ what is for sale ------------------------------------------------ */
export function shop(env) {
  const links = {}; // a Payment Link's id → what it sells
  for (const part of String(conf(env, 'ORG_PAYMENT_LINKS') || '').split(',')) { const m = /^\s*(base|seats|ent|store\d{1,5})\s*=\s*(plink_[A-Za-z0-9]{6,250})\s*$/.exec(part); if (m) links[m[2]] = m[1]; }
  const address = name => { const u = String(conf(env, name) || '').trim(); return /^https:\/\/[^/\s?#]+\/\S*$/.test(u) ? u : ''; };
  const s = { links, base: address('ORG_BUY_URL'), seats: address('ORG_SEATS_URL'), ent: address('ORG_ENT_URL'), key: String(conf(env, 'ORG_STRIPE_SECRET_KEY') || '').trim(), hook: String(conf(env, 'ORG_STRIPE_WEBHOOK_SECRET') || '').trim() };
  for (const part of String(conf(env, 'ORG_STORAGE_URLS') || '').split(',')) { const m = /^\s*(store\d{1,5})\s*=\s*(\S+)\s*$/.exec(part); if (m && isAddon(m[1]) && /^https:\/\/[^/\s?#]+\/\S*$/.test(m[2])) s[m[1]] = m[2]; } // (idea 24: a link for each size of extra storage)
  s.sells = kind => !!(s[kind] && s.key && s.hook && Object.values(links).includes(kind));
  return s;
}
// <team id><ticket id>, as it comes back on a Checkout Session.
const REF = /^(t_[A-Za-z0-9_-]{22})([A-Za-z0-9_-]{16})$/;
const parseRef = text => { const m = REF.exec(String(text || '')); return m ? { tid: m[1], id: m[2] } : null; };

/* ----------------------------------------------------- Stripe ----------------------------------------------------- */
// One call, answered within 5 seconds or not at all. `res` is null when Stripe was not reached or did not answer whole.
async function talk(env, path, method) {
  const key = shop(env).key; if (!key) refuse('not-ready');
  let res = null, body = null;
  try {
    res = await fetch('https://api.stripe.com/v1/' + path, { method, headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': STRIPE_VERSION }, signal: AbortSignal.timeout(limit('stripeMs', 5000)) });
    body = await res.json();
  } catch { res = null; }
  return { res, body };
}
// One read. null: Stripe has no such thing. Anything else that is not an answer is a refusal (`server`, or `not-ready`
// without the key), which a webhook passes back so that Stripe sends its event again.
export async function stripe(env, path) {
  const { res, body } = await talk(env, path, 'GET');
  if (res && res.status === 404) return null;
  if (!res || !res.ok) { console.error('org stripe ' + (res ? res.status : 'unreachable') + ' ' + path.split(/[/?]/)[0]); refuse('server'); } // which kind of thing was asked for, never which one
  return body;
}
// The one thing written to Stripe: a subscription is cancelled, at once, with no refund and nothing more charged.
// 'done' (also when Stripe has no such running subscription: it is over already), or 'refused' when Stripe answers
// that it will not do it: any refusal of its own (a 4xx: 403 when the key has no "Subscriptions: Write", and an
// account that may not cancel by the API may be told so with a 400 as well), except those that mean "ask again"
// (408, 409, 429). No answer, a 5xx or one of those is the refusal `server`, as for a read: the caller tries again.
const AGAIN = [408, 409, 429];
export async function cancel(env, id) {
  const { res } = await talk(env, 'subscriptions/' + encodeURIComponent(id), 'DELETE');
  if (res && (res.ok || res.status === 404)) return 'done';
  const s = res ? res.status : 0;
  console.error('org stripe ' + (s || 'unreachable') + ' cancel');
  return s >= 400 && s < 500 && !AGAIN.includes(s) ? 'refused' : refuse('server');
}
// Whether the key may do that one write, asked of Stripe by trying it on a subscription that does not exist: 404 means it
// may (Stripe looked for it), a refusal of Stripe's own (403: no "Subscriptions: Write", or the other mode's key) that it
// may not. 'yes' | 'no' | 'unknown' (Stripe not reached), kept a while in this copy of the Worker. A key that may not
// cancel sells nothing (buy()), since a team deleted under it would be charged on; the owner's totals show it.
const probed = new Map(), PROBE = 'sub_probe000000';
export async function mayCancel(env, t = Date.now()) {
  const key = shop(env).key; if (!key) return 'unknown';
  const was = probed.get(key); if (was && t < was.until) return was.may;
  const { res } = await talk(env, 'subscriptions/' + PROBE, 'DELETE'), s = res ? res.status : 0;
  const may = s === 404 ? 'yes' : s >= 400 && s < 500 && !AGAIN.includes(s) ? 'no' : 'unknown';
  if (may === 'no') console.error('org stripe key-cannot-cancel');
  probed.set(key, { may, until: t + (may === 'yes' ? HOUR : MIN) });
  return may;
}
// Stripe signs each event: the header `Stripe-Signature` holds `t=<seconds>` and one or more `v1=<HMAC-SHA-256, in hex,
// of "<t>.<the body exactly as sent>" with the endpoint's secret>` (more than one while a secret is being changed),
// among entries to ignore (`v0`, and others Stripe may add). Every v1 is compared, each in constant time; then the
// time must be within five minutes of this clock. The event, or null.
export async function stripeEvent(raw, header, secret, t = now()) {
  let stamp = ''; const sigs = [];
  for (const part of String(header || '').split(',')) { const i = part.indexOf('='); if (i < 0) continue; const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim(); if (k === 't') stamp = v; else if (k === 'v1') sigs.push(v); }
  if (!secret || !/^\d{1,12}$/.test(stamp) || !sigs.length || sigs.length > 10) return null;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', key, enc.encode(stamp + '.' + raw)));
  let good = false; for (const s of sigs) if (same(s, want)) good = true;
  if (!good) return null;
  if (Math.abs(t / 1000 - Number(stamp)) > BILLING.webhookSeconds) return null;
  try { const ev = JSON.parse(raw); return ev && typeof ev === 'object' && !Array.isArray(ev) ? ev : null; } catch { return null; }
}
// A subscription as Stripe shows it, in the few things a team keeps. The period's end is on the items (and on the
// subscription itself in older versions); the quantity is the seats of a seat subscription.
// It comes with the last of its invoices that was paid (subscription(), below): `paid` is the end of the period that
// invoice paid for, the last period that was paid; `money` is what the invoice took, for the owner's list should the
// server have to cancel. A day to end on (`cancel_at`) counts as ending with the period only when it is no later than
// the period's end.
const subOfInvoice = inv => idOf(inv && inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || idOf(inv && inv.subscription);
const periodEnd = inv => Math.max(0, ...((inv && inv.lines && Array.isArray(inv.lines.data) ? inv.lines.data : []).map(l => Number(l && l.period && l.period.end) || 0))) * 1000;
function readSub(s, cur = {}) {
  const items = (s.items && Array.isArray(s.items.data) ? s.items.data : []);
  const until = Math.max(0, Number(s.current_period_end) || 0, ...items.map(i => Number(i.current_period_end) || 0)) * 1000;
  const qty = items.length ? items.reduce((n, i) => n + (Number.isInteger(i.quantity) && i.quantity > 0 ? i.quantity : 0), 0) : Number.isInteger(s.quantity) ? s.quantity : 1;
  const inv = s.paid_invoice && typeof s.paid_invoice === 'object' ? s.paid_invoice : null;
  const paid = Math.max(cur.paid || 0, inv ? periodEnd(inv) : 0), endsOn = Number(s.cancel_at) > 0 ? s.cancel_at * 1000 : 0;
  const money = inv ? { amount: Number(inv.amount_paid) || 0, currency: String(inv.currency || '').slice(0, 8), on: (Number(inv.status_transitions && inv.status_transitions.paid_at) || Number(inv.created) || 0) * 1000 } : cur.money || null;
  return { status: String(s.status || ''), until, qty, start: (Number(s.start_date) || Number(s.created) || 0) * 1000, paid, money, cancelAtEnd: !!s.cancel_at_period_end || (endsOn > 0 && endsOn <= until), endedAt: Number(s.ended_at) > 0 ? s.ended_at * 1000 : null, ...(s.free ? { free: true } : {}) };
}

/* -------------------------------------------- a team's own record -------------------------------------------- */
const held = new WeakMap(); // a Team object → its record, read once
export function load(team) {
  let bill = held.get(team.object);
  if (!bill) {
    bill = team.kv.get('bill');
    // A team starts on its 14-day trial; one that got no trial (its address had used it, or every place was taken)
    // starts unpaid, read-only, with 14 days to pay (§12.2). The days run from the server's own clock at the start.
    if (!bill) { const made = team.made || {}, at = made.at || team.now(); bill = { v: 1, trial: !!made.trial, trialEnds: made.trial ? dayAfter(at + BILLING.trialDays * DAY) : null, deleteOn: made.trial ? null : dayAfter(at + BILLING.unpaidDays * DAY), readonlySince: null, lateSince: null, subs: {}, undone: {}, told: {}, over: null }; }
    held.set(team.object, bill);
  }
  return bill;
}
export function save(team, bill) { held.set(team.object, bill); team.kv.put('bill', bill); }
export const forget = team => { held.delete(team.object); pauses.delete(team.object); };
// The alarm, brought near: notices and deadlines are the alarm's work (alarms.mjs).
export const real = (team, at) => Date.now() + (at - team.now());
export const soon = team => team.object.state.waitUntil(team.setAlarm(Date.now() + 1e3).catch(() => {}));
// The clock a team's days are read by. While the server was closed time stood still for every deadline (§10.11): from
// the moment an alarm noted the stop until the first alarm that runs open again has added the time to each of them,
// a team is seen as it was at the stop, so no trial is shown as ended for the hour in between.
const pauses = new WeakMap();
export function clock(team) {
  const t = team.now(); let p = pauses.get(team.object);
  if (!p || t - p.at > MIN || t < p.at) { // stood still since a stop (`pausedAt`), or since nothing was on sale (`unsoldAt`)
    const since = Math.min(team.object.kv('pausedAt') || Infinity, team.object.kv('unsoldAt') || Infinity);
    p = { at: t, since: since === Infinity ? 0 : since }; pauses.set(team.object, p);
  }
  return p.since ? Math.min(t, p.since) : t;
}
export const awake = (team, t) => pauses.set(team.object, { at: t, since: 0 }); // the open alarm has added the time: the clock runs again

/* ------------------------------------------------ what a team is ------------------------------------------------ */
// A refund stands for good; a dispute until it is won (one that is lost stands too, unless it is won after all). A
// mark undoes the period its invoice paid for, and no later one.
const inForce = u => u.refund || u.open.length > 0 || (u.lost || []).length > 0;
const marks = (bill, id) => Object.values(bill.undone).filter(u => u.sub === id && inForce(u));
const struck = (bill, id, s) => marks(bill, id).some(u => u.until >= s.until);
// How long a subscription that Stripe shows as running counts as paid for: for the whole of a period that was paid;
// for one that was not, 30 days past the last one that was (past its start, when none ever was), and no longer,
// however long Stripe goes on showing it as running. Like every other deadline, that moment is moved to 12:00 UTC on
// the day after the date it falls on (dayAfter()), so the date an admin is shown is a whole last day everywhere.
const lateEnd = s => (s.until && (s.paid || 0) >= s.until ? Infinity : dayAfter((s.paid || s.start || 0) + lateGrace()));
const live = (bill, id, s, t) => COUNTS.includes(s.status) && !s.free && t < lateEnd(s) && !struck(bill, id, s);
// The extra seats a team counts: those of each seat subscription that counts (`but`: leaving that one out). A team counts
// at most `seatsMax` (200): Add seats is not sold past it, and a seat purchase that would take the team past it pays for
// nothing (takeSession), so nobody is charged for seats that add nothing.
const extraSeats = (bill, t, but = '') => Object.entries(bill.subs).reduce((n, [id, s]) => n + (id !== but && s.kind === 'seats' && live(bill, id, s, t) ? s.qty || 0 : 0), 0);
const seatsMax = () => limit('extraSeatsMax');
// The Enterprise subscription that counts ([id, sub], or null; `but`: leaving that one out), and whether a base counts.
const entLive = (bill, t, but = '') => Object.entries(bill.subs).find(([id, s]) => id !== but && isEnt(s.kind) && live(bill, id, s, t)) || null;
const baseLive = (bill, t) => Object.entries(bill.subs).some(([id, s]) => s.kind === 'base' && live(bill, id, s, t));
// Enterprise's 30 days' grace (B6, A4): when no Enterprise subscription counts any more, what it adds carries on for
// lateGrace() (30 days), counted from when the last one that was paid for stopped: the end of its last paid period, or
// the moment it was cancelled, if sooner. A late payment is the same 30 days, not 30 more: lateEnd() above lets a
// subscription whose renewal has not been paid count for exactly that long. One whose payment was undone (a refund in
// full, a dispute) or that only ever had free invoices gives no grace. → the moment the grace ends, or 0 (never on it).
const entGraceEnd = bill => Object.entries(bill.subs).reduce((end, [id, s]) => {
  if (!isEnt(s.kind) || s.free || !((s.paid || 0) > 0) || struck(bill, id, s)) return end;
  const from = OVER.includes(s.status) && s.endedAt ? Math.min(s.endedAt, s.paid) : s.paid;
  return Math.max(end, dayAfter(from + lateGrace()));
}, 0);
// A base that is paying, or that can come back by a payment at Link (it is late or unpaid, or its payment is in
// dispute), and that does not end with its period: no second base is sold beside it, and one that arrives all the
// same pays for nothing. (A base whose payment went back to the buyer, refunded in full or a dispute lost, is not one
// of these: its team may buy again.)
const refunded = (bill, id, s) => Object.values(bill.undone).some(u => u.sub === id && (u.refund || (u.lost || []).length > 0) && u.until >= s.until);
const holds = (bill, id, s) => s.kind === 'base' && (PAYING.includes(s.status) || s.status === 'unpaid') && !s.cancelAtEnd && !refunded(bill, id, s);
// The deletion day of a team that has stopped: 183 days after it turned read-only (14 for one that never paid and had
// no trial), and never less than 8 days from the moment it is set, so the whole last week of warnings is always sent.
const lastDay = (t, since, state) => dayAfter(Math.max(since + (state === 'unpaid' ? BILLING.unpaidDays : BILLING.readonlyDays) * DAY, t + (BILLING.lastWeekDays + 1) * DAY));
const NEVER = ['', 'incomplete', 'incomplete_expired'];                // a subscription whose first payment never came
// §12.5's state. Asked on every request, so it only reads; the one thing it writes, once, is the day a team was first
// seen with more members than seats (the 14 days' notice of §12.8 runs from then), and only from the committed log.
export function view(team, { admin = false } = {}) {
  const bill = load(team), t = clock(team), c = team.counts(), subs = Object.entries(bill.subs);
  const base = subs.filter(([id, s]) => s.kind === 'base' && live(bill, id, s, t)), extra = subs.filter(([id, s]) => s.kind === 'seats' && live(bill, id, s, t));
  const good = base.filter(([, s]) => s.status !== 'past_due');
  const state = good.length ? 'paid' : base.length ? 'late' : bill.trialEnds && t < bill.trialEnds ? 'trial'
    : !bill.trialEnds && !subs.some(([, s]) => s.kind === 'base' && !NEVER.includes(s.status || '')) ? 'unpaid' : 'readonly';
  const paying = state === 'paid' || state === 'late', stopped = state === 'readonly' || state === 'unpaid';
  const top = (good.length ? good : base).sort((a, b) => b[1].until - a[1].until)[0];
  const seats = limit('baseSeats', BILLING.baseSeats) + Math.min(seatsMax(), extraSeats(bill, t)); // 10, and the seats of each seat subscription that is paid for (a number Stripe could still change past the most)
  const readonlySince = state === 'readonly' ? bill.readonlySince || (bill.trialEnds && bill.trialEnds <= t ? bill.trialEnds : t) : null;
  const deleteOn = !stopped ? null : bill.deleteOn || lastDay(t, state === 'unpaid' ? t : readonlySince, state);
  const isOver = !stopped && c.members > seats, fresh = () => ({ since: t, readonlyOn: dayAfter(t + BILLING.overSeatsNoticeDays * DAY) });
  // Only the committed log moves the over-seats days. While a batch of entries is being checked (`pending`), the
  // counts are of entries the log may yet refuse: they are answered from, and nothing is written.
  let over = bill.over;
  if (team.object && team.object.pending) over = isOver ? bill.over || fresh() : null;
  else if (isOver && !bill.over) { over = bill.over = fresh(); save(team, bill); soon(team); }
  else if (!isOver && bill.over) { over = bill.over = null; delete bill.told.over0; delete bill.told.over11; delete bill.told.overOn; save(team, bill); team.sql.exec("DELETE FROM mailq WHERE kind = 'over-seats'"); } // (a warning still waiting to be sent is no longer true)
  // `paidUntil` is the end of the last period that was paid for, never of one nobody has paid for yet.
  const out = { state, trialEnds: state === 'trial' ? bill.trialEnds : null, paidUntil: paying ? top[1].paid || null : null, readonlySince, deleteOn, lateSince: state === 'late' ? bill.lateSince || t : null, seats, members: c.members, invitations: c.invitations };
  if (over) out.over = { since: over.since, readonlyOn: over.readonlyOn };
  out.storage = storageOf(bill, t); // extra storage, GiB (idea 24)
  // Enterprise (B6): only while the base is paid for (or late), and an Enterprise subscription counts beside it.
  const ent = paying ? entLive(bill, t) : null;
  out.ent = !!ent;
  // …and its 30 days' grace once it has stopped (A4): `entGrace`, the moment the grace ends, while it runs; `entEnded`,
  // that moment, once it has passed. Neither on a team that is not paying (it is read-only: nothing Enterprise adds is
  // of use) or that never had Enterprise.
  if (paying && !ent) { const g = entGraceEnd(bill); if (g > t) out.entGrace = g; else if (g) out.entEnded = g; }
  if (admin) { // Stripe's ids only for the admin
    if (paying) { out.base = { sub: top[0], cancelAtEnd: !!top[1].cancelAtEnd }; if (lateEnd(top[1]) < Infinity) out.lateEnds = lateEnd(top[1]); } // (the day a payment that has not come stops counting)
    out.seatSubs = extra.map(([id, s]) => ({ sub: id, qty: s.qty, until: s.until }));
    out.storageSubs = subs.filter(([id, s]) => isAddon(s.kind) && live(bill, id, s, t)).map(([id, s]) => ({ sub: id, kind: s.kind, qty: s.qty, until: s.until }));
    if (ent) out.entSub = { sub: ent[0], cancelAtEnd: !!ent[1].cancelAtEnd, until: ent[1].until };
  }
  return out;
}
export const billing = (team, { admin = false } = {}) => view(team, { admin });
// Whether a team is on Enterprise now (B6). Every Enterprise-only route asks this and refuses `enterprise` when it is
// false. True through the 30 days' grace after Enterprise stops (A4): only after it do promotions, and company sign-in,
// domain and provisioning setup, stop; a policy that needs Enterprise is then paused, never rewritten (policy.mjs).
export const isEnterprise = team => { const v = view(team); return !!v.ent || !!v.entGrace; };
// What a device is shown (§12.5, §12.9), on every road it hears it by: one function, so no road shows more. Stripe's
// ids only to an admin's device, and never in a Play or iPhone app; `sell` (a price and a Buy may be drawn) only on an
// admin's device, only while something is on sale, and never in a store app.
export function deviceBilling(team, { admin = false, store = false } = {}) {
  const out = view(team, { admin });
  if (!admin || store) { delete out.base; delete out.seatSubs; delete out.storageSubs; delete out.entSub; }
  out.sell = !!admin && !store && shop(team.env).sells('base');
  if (out.sell) { out.sellStorage = Object.keys(ADDON.sizes).filter(k => shop(team.env).sells(k)); out.sellEnt = shop(team.env).sells(ENTERPRISE.kind); } // (idea 24; B6)
  return out;
}
// Read-only is the server's refusal (§12.7): a team that is not paid for and has no trial running takes no writes;
// with more members than seats for 14 days, members take none and the admin still does (§12.8).
export function mayWrite(team, mid) {
  const v = view(team);
  if (v.state === 'readonly' || v.state === 'unpaid') return 'read-only';
  if (v.over && clock(team) >= v.over.readonlyOn && mid !== team.state.admin) return 'over-seats';
  return true;
}
// A seat is a place for one member; an open invitation holds one while it waits (§12.1).
export function maySeat(team) { // (a read-only team is refused before this is asked: mayWrite)
  const v = view(team);
  if (v.over) return 'over-seats';
  return v.members + v.invitations < v.seats ? true : 'seats';
}
export function quota(team) {
  const v = view(team), paid = v.state === 'paid' || v.state === 'late';
  return { text: textQuota(v.state), files: limit('quotaFilesSeats', filesQuota(v.state, v.seats - limit('baseSeats', BILLING.baseSeats))) + (v.state === 'trial' || v.state === 'unpaid' ? 0 : v.storage * GiB), requestsDay: LIMITS.requestsDay[paid ? 'paid' : v.state === 'readonly' ? 'readonly' : 'trial'] };
}

/* ---------------------------------------------- when something changes ---------------------------------------------- */
// The days that follow from what a team now is. Paying again clears the read-only day and the deletion day (decision
// 3); stopping sets them. Read-only runs from the day the base that was paying until now stopped (the day Stripe says
// it ended; the day its unpaid 30 days ran out; today for a payment undone), never from an older subscription's end,
// or from the day the trial ran out; the deletion day follows by lastDay(). A team that never had a trial and never
// paid has its 14 days. Why it stopped is kept for the email (`stop`).
function follow(team, bill) {
  const t = clock(team), v = view(team, { admin: true }), paying = v.state === 'paid' || v.state === 'late';
  if (paying) { bill.readonlySince = null; bill.deleteOn = null; bill.stop = null; bill.lw = null; bill.paying = v.base.sub; }
  else if (v.state === 'trial') bill.paying = false;
  else if (bill.deleteOn === null || bill.deleteOn === undefined) { // it has just stopped: the days are set once, and stand until it pays
    const id = typeof bill.paying === 'string' ? bill.paying : '', was = bill.subs[id] || null, fromTrial = !was && !!bill.trialEnds && bill.trialEnds <= t;
    const why = !was ? 'sub' : struck(bill, id, was) ? 'undone' : was.status === 'past_due' || was.status === 'unpaid' ? 'late' : 'sub';
    const at = !was ? t : why === 'sub' ? was.endedAt || t : was.status === 'past_due' && why === 'late' ? lateEnd(was) : t;
    const since = fromTrial ? bill.trialEnds : Math.min(t, at);
    bill.readonlySince = v.state === 'readonly' ? since : null;
    bill.deleteOn = lastDay(t, since, v.state);
    bill.stop = fromTrial ? 'trial' : why; bill.paying = false; bill.lw = null;
  }
  bill.lateSince = v.state === 'late' ? bill.lateSince || t : null;
  return v;
}
// Every change to a team's record goes through here, one at a time (the caller holds the team's queue): the change is
// made on a copy, so a refusal half way (Stripe not answering) leaves the team exactly as it was; then it is written
// once, and whoever must know is told: the team's sockets (a `bill` frame), the Meter (a trial's place is freed the
// day the team pays, decision 21; the team's kind decides its brakes), and the alarm, which sends the notices.
const WARNINGS = ['trial-ending', 'trial-ended', 'unpaid-ending', 'card-failing', 'readonly', 'last-week', 'over-seats'];
// Is a warning no longer true of the team as it now is? (notices.mjs asks again at the moment one is sent.)
export const untrue = (kind, v) => (kind === 'trial-ending' ? v.state !== 'trial' : kind === 'unpaid-ending' ? v.state !== 'unpaid' : kind === 'card-failing' ? v.state !== 'late' : kind === 'over-seats' ? !v.over : WARNINGS.includes(kind) ? v.state !== 'readonly' : false);
const whatMatters = bill => JSON.stringify(bill, (k, v) => (k === 'at' || k === 'tried' ? undefined : v));
export async function change(team, fn) {
  const state0 = view(team).state, was = JSON.stringify(load(team)), bill = JSON.parse(was);
  const before = team.object && team.object.actBill ? view(team, { admin: true }) : null; // for the activity log (activity.mjs)
  const out = await fn(bill);
  held.set(team.object, bill);
  const v = follow(team, bill);
  await entAlone(team, bill, v);
  let free = false; if ((v.state === 'paid' || v.state === 'late') && v.paidUntil && bill.trial && !bill.freed) { bill.freed = true; free = true; } // (a payment that has not cleared frees no trial's place)
  if (JSON.stringify(bill) === was) return out;
  save(team, bill);
  if (whatMatters(bill) === whatMatters(JSON.parse(was))) return out; // only when Stripe was last asked has changed: nobody need hear of that
  if (free) await meter(team.env, 'trial-end', { tid: team.tid }).catch(() => null);
  if ((v.state === 'paid' || v.state === 'late') && bill.lwOn) { bill.lwOn = null; save(team, bill); await meter(team.env, 'last-week', { tid: team.tid, until: 0 }).catch(() => null); }
  // A warning still waiting in the queue for a day with room is not sent once it is no longer true.
  for (const kind of WARNINGS) if (untrue(kind, v)) team.sql.exec('DELETE FROM mailq WHERE kind = ?', kind);
  if (before) team.object.actBill(before, v); // payments, seats and storage, in the activity log (B2, idea 9)
  team.billingChanged(); soon(team);
  if (v.state !== state0) team.object.state.waitUntil(team.object.report().catch(() => {}));
  return out;
}
// A subscription as Stripe has it now, with the last of its invoices that was paid: the latest one, which comes with
// it, or (while a payment is still owing) the one before, which is asked for. null: Stripe shows nothing of it.
async function subscription(env, id) {
  const s = await stripe(env, 'subscriptions/' + encodeURIComponent(id) + '?expand[]=latest_invoice'); if (!s) return null;
  const latest = s.latest_invoice && typeof s.latest_invoice === 'object' ? s.latest_invoice : null;
  // Only money paid counts: an invoice paid at $0 (a 100% promotion code) pays for nothing, and a subscription that
  // has had only such invoices is `free`: it counts for nothing (live()).
  const counts = i => !!i && i.status === 'paid' && Number(i.amount_paid) > 0;
  if (counts(latest)) s.paid_invoice = latest;
  else if (!OVER.includes(String(s.status))) {
    const list = await stripe(env, 'invoices?subscription=' + encodeURIComponent(id) + '&status=paid&limit=10'), data = (list && Array.isArray(list.data) ? list.data : []);
    s.paid_invoice = data.find(counts) || null;
    s.free = !s.paid_invoice && (data.length > 0 || (!!latest && latest.status === 'paid'));
  }
  return s;
}
// The Enterprise subscription never outlives the base (B6): once no base counts (it was cancelled, it ended, its payment
// was undone or never came), each Enterprise subscription Stripe still runs is cancelled there, and what was paid for
// time past now goes on the owner's list. Queued once (the cancellation queue makes it, outside the team's queue); a
// failure to reach the Meter leaves it for the next change, never the change itself undone.
async function entAlone(team, bill, v) {
  if (v.state === 'paid' || v.state === 'late') return;
  const t = team.now();
  for (const [id, s] of Object.entries(bill.subs)) {
    if (!isEnt(s.kind) || OVER.includes(s.status) || rows(team, 'SELECT 1 AS x FROM cancelq WHERE sub = ?', id).length) continue;
    const owes = (s.paid || 0) > t && !!s.money && s.money.amount > 0 && !struck(bill, id, s);
    try { await stop(team, id, 'base-ended', s.money, owes, true); } catch { console.error('org ent-alone ' + team.tid); }
  }
}
// Ask Stripe what these subscriptions are now (outside the team's queue), and keep its answers (inside it).
export async function ask(team, ids) {
  const at = team.now(), got = {};
  for (const id of ids) got[id] = { at, s: await subscription(team.env, id) };
  return got;
}
// A subscription Stripe shows nothing of (a 404) is not thereby over: that is also what a key of the wrong account or
// mode is answered. What was last known stands, the first time is noted (`missing`), and Stripe is asked again each
// day. Only one that is still missing 7 days on, and past the period it paid for (one that never paid: 7 days past its
// start), is taken as ended (`gone`); and before its team is deleted it is asked about once more (alarms.mjs). One
// Stripe has shown as over stays over. So the doubt has an end, and never holds a deletion for ever (rulings-7, 6).
export function keep(team, bill, got) {
  for (const id of Object.keys(got || {})) {
    const cur = bill.subs[id], g = got[id];
    if (!cur || (cur.at || 0) > g.at) continue; // not this team's; or a newer answer is kept already
    if (g.s) { bill.subs[id] = { kind: cur.kind, ...readSub(g.s, cur), at: g.at }; continue; }
    if (!cur.status) refuse('server'); // never yet shown by Stripe: nothing to stand on
    console.error('org stripe 404 subscriptions');
    // Stripe showed it over, or it was taken as ended below: a 404 casts no doubt on that, and only Stripe showing it
    // again brings one back. (One taken as ended is out of doubt: it holds no deletion, alarms.mjs.)
    if (OVER.includes(cur.status)) { const same = { ...cur, at: g.at }; if (cur.gone) delete same.missing; bill.subs[id] = same; continue; }
    const missing = cur.missing || g.at, over = g.at >= missing + MISSING_DAYS * DAY && g.at >= (cur.paid || (cur.start || 0) + MISSING_DAYS * DAY);
    if (!over) { bill.subs[id] = { ...cur, missing, at: g.at }; continue; }
    const ended = { ...cur, status: 'canceled', cancelAtEnd: false, endedAt: g.at, gone: missing, at: g.at }; delete ended.missing; // `gone`: since when Stripe showed nothing of it
    bill.subs[id] = ended;
  }
}
// What a buyer paid for a subscription the server cancels is theirs to have back, and the server refunds nothing: it
// goes on the owner's list (the Meter keeps it: team, subscription, the amount and the day as Stripe gives them), and
// the owner refunds by hand. A cancellation Stripe refused goes on the list too, as still being charged. The log
// names the team and no more.
const owed = (env, tid, sub, why, money) => meter(env, 'owed-put', { sub, tid, why, amount: (money && money.amount) || 0, currency: (money && money.currency) || '', paid: (money && money.on) || 0 });
// A cancellation is decided inside the team's queue and made outside it (review 24): Stripe's slowest call never holds
// a member's write. The decision is a row of the team's own cancellation queue (`cancelq`: the subscription, why, what
// it took, whether that is owed, the tries so far and when the next is due), put on the owner's list first when money
// is owed, so a cancellation is never made and then forgotten. Whoever held the queue makes the cancellations once it
// has let go of it (cancels(), below), before it answers; one Stripe does not answer is tried again by the team's
// alarm, later each time. `mark`: the team's record shows the subscription as ended once Stripe has cancelled it.
// A subscription already queued for a reason of its own (it pays for nothing) keeps that reason when the team's going
// queues it too: only the going's own reason is taken back with it (stillDue(), below).
async function stop(team, sub, why, money, owes, mark = false) {
  if (owes && (await owed(team.env, team.tid, sub, why, money)).status !== 200) refuse('server');
  team.sql.exec("INSERT INTO cancelq VALUES (?, ?, ?, ?, 0, ?, ?) ON CONFLICT (sub) DO UPDATE SET why = CASE WHEN cancelq.why IN ('deleted', 'ended', 'wind-down') THEN excluded.why ELSE cancelq.why END, money = excluded.money, owes = MAX(owes, excluded.owes), due = MIN(due, excluded.due), mark = MAX(mark, excluded.mark)",
    sub, why, JSON.stringify(money || null), owes ? 1 : 0, team.now(), mark ? 1 : 0);
}
// …and for a payment that names a team that is gone, which has no queue: at once.
async function stopNow(env, tid, sub, why, money, owes) {
  if (owes && (await owed(env, tid, sub, why, money)).status !== 200) refuse('server');
  const done = (await cancel(env, sub)) === 'done';
  if (!done) await owed(env, tid, sub, 'uncancelled', owes ? money : null).catch(() => null);
  else if (!owes) await meter(env, 'owed-cancelled', { sub, why }).catch(() => null); // a try that Stripe refused before is put right on the list
  if (owes || !done) console.warn('org owed ' + tid);
  return done;
}
// The cancellations that are due (`all`: every one, however soon it was to be tried again), made one at a time for a
// team, outside its queue. Each that Stripe made, or refused, leaves the queue (a refusal is on the owner's list, as
// still being charged); one Stripe did not answer stays, due again a minute on, then 2, 4… up to 6 hours, and the
// team's alarm is brought to it. → { done, refused, left }: the subscriptions in each case.
const againAfter = tries => Math.min(6 * HOUR, MIN * 2 ** Math.min(Math.max(0, tries - 1), 12));
const cancelling = new WeakMap(); // a Team object → its cancellations under way, so two callers never make the same one at once
export function cancels(team, { all = false, deleting = false } = {}) {
  const run = () => cancelNow(team, all, deleting), p = (cancelling.get(team.object) || Promise.resolve()).then(run, run);
  cancelling.set(team.object, p.catch(() => {}));
  return p;
}
// A cancellation decided because the team was going is made only while it still is: one that
// waited for Stripe is looked at again before each try, never made on the old decision. The deletion day's ('deleted')
// stands only while the team is still read-only or unpaid past its deletion day, and is made only by the alarm that has
// just asked Stripe about every subscription and found it so (`deleting`): a payment made meanwhile (the open invoice
// paid at Link) makes the team paid, and its cancellation goes. The admin's end ('ended') stands only while that end is
// under way: one that failed takes its cancellations back with it (op_end, dropEnded()). One that goes is taken off
// the owner's list too, where it was put as owed for that reason. → 'drop' | 'wait' | 'go'.
const stillDue = (team, r, deleting) => {
  if (r.why === 'ended') return team.object.ending && team.object.ending() ? 'go' : 'drop';
  if (r.why !== 'deleted') return 'go';
  const v = view(team, { admin: true });
  if (!((v.state === 'readonly' || v.state === 'unpaid') && clock(team) >= v.deleteOn)) return 'drop';
  return deleting ? 'go' : 'wait';
};
async function unqueue(team, r) {
  team.sql.exec('DELETE FROM cancelq WHERE sub = ? AND why = ?', r.sub, r.why);
  if (r.owes) await meter(team.env, 'owed-withdraw', { sub: r.sub, why: r.why }).catch(() => null);
}
// The admin's end failed (op_end): what it decided to cancel, and has not, is no longer to be cancelled.
export async function dropEnded(team) {
  for (const r of rows(team, "SELECT sub, why, owes FROM cancelq WHERE why = 'ended'")) await unqueue(team, r);
}
async function cancelNow(team, all, deleting) {
  const out = { done: [], refused: [], left: [] }, list = rows(team, 'SELECT sub, why, money, owes, tries, due, mark FROM cancelq ORDER BY due');
  for (const r of list) {
    const how0 = stillDue(team, r, deleting);
    if (how0 === 'drop') { await unqueue(team, r); continue; }
    if (how0 === 'wait' || (!all && r.due > team.now())) { out.left.push(r.sub); continue; }
    let how; try { how = await cancel(team.env, r.sub); } catch { how = 'again'; }
    if (how === 'again') { team.sql.exec('UPDATE cancelq SET tries = ?, due = ? WHERE sub = ?', r.tries + 1, team.now() + againAfter(r.tries + 1), r.sub); out.left.push(r.sub); continue; }
    if (how === 'done') { if (!r.owes) await meter(team.env, 'owed-cancelled', { sub: r.sub, why: r.why }).catch(() => null); out.done.push(r.sub); }
    else { await owed(team.env, team.tid, r.sub, 'uncancelled', r.owes ? JSON.parse(r.money || 'null') : null).catch(() => null); out.refused.push(r.sub); }
    if (r.owes || how !== 'done') console.warn('org owed ' + team.tid);
    team.sql.exec('DELETE FROM cancelq WHERE sub = ?', r.sub);
  }
  // The result kept, in a short turn of the queue: a subscription the team still counted is ended.
  const marked = list.filter(r => r.mark && out.done.includes(r.sub)).map(r => r.sub);
  if (marked.length) await team.object.serial(() => change(team, bill => { const t = team.now(); for (const id of marked) { const o = bill.subs[id]; if (!o || OVER.includes(o.status)) continue; const c = { ...o, status: 'canceled', endedAt: t }; if (o.missing) { c.gone = o.missing; delete c.missing; } bill.subs[id] = c; } })).catch(() => {});
  const next = nextCancel(team, { deleting }); if (next) await team.setAlarm(real(team, next)).catch(() => {});
  return out;
}
// When the next cancellation is due. The deletion day's wait for the alarm that decides the deletion (run() comes
// back for that day by itself), so they bring the alarm nearer only while it is deleting.
export const nextCancel = (team, { deleting = false } = {}) => (rows(team, deleting ? 'SELECT MIN(due) AS d FROM cancelq' : "SELECT MIN(due) AS d FROM cancelq WHERE why <> 'deleted'")[0] || {}).d || null;
// A subscription that pays for nothing is cancelled at once. `s`: as Stripe has just shown it. One that is over
// already is left alone (this is also how the events that follow the server's own cancellation end).
async function unpay(team, sub, s, why) {
  if (!s || OVER.includes(String(s.status))) return;
  const r = readSub(s);
  await stop(team, sub, why, r.money, !!(r.money && r.money.amount > 0));
}
// Every subscription of a team that is about to be deleted is cancelled first, so nobody is charged for a team that
// is gone. What was paid for a period that is not over goes on the owner's list. Stripe is asked about them outside the
// team's queue (endAsk); in it, each that runs on is put in the cancellation queue (endSubs). → false when one cannot
// be cancelled (Stripe shows nothing of it): it is on the list and in the log, and the caller says so in the team's
// last email, as for one whose cancellation Stripe refuses. If Stripe was not asked about one, this is the refusal
// `server`, and the deletion waits.
const toEnd = bill => Object.keys(bill.subs).filter(id => !OVER.includes(bill.subs[id].status) || bill.subs[id].gone);
export const endAsk = team => ask(team, toEnd(load(team)));
export async function endSubs(team, why, got) {
  const bill = load(team), t = team.now(); let all = true;
  for (const id of toEnd(bill)) {
    if (!got[id]) refuse('server');
    const s = got[id].s;
    if (s && OVER.includes(String(s.status))) continue;
    if (!s) { await owed(team.env, team.tid, id, 'uncancelled', null).catch(() => null); console.warn('org owed ' + team.tid); all = false; continue; }
    const r = readSub(s, bill.subs[id]), owes = r.paid > t && r.paid >= r.until && !!r.money && r.money.amount > 0 && !struck(bill, id, r);
    await stop(team, id, why, r.money, owes);
  }
  return all;
}
// The admin deletes the team (POST /t/:t/end). S1's op_end asks here once it has checked the code and the `end` entry
// and marked the team `ending` (it takes no writes meanwhile), with the team's queue let go: a payment whose event has
// not been taken (late, or lost) is looked for first, whatever the minute's limit, and taken as its event would be;
// then Stripe is asked about every subscription; then, in the queue, each that runs on is put in the cancellation queue;
// then, out of it, every cancellation is made. If Stripe cannot be asked this refuses (`server`), and the team stays.
// → { all (false: one could not be cancelled), done (those cancelled now), left (those Stripe did not answer about: the
// team stays, and its admin is told which were cancelled already), none (the team never had a subscription) }.
export async function onEnd(team) {
  const found = await askClaims(team, { force: true }), got = await endAsk(team);
  for (const a of found) Object.assign(got, a.got || {});
  let all = true, none = false;
  await team.object.serial(async () => {
    for (const a of found) await change(team, bill => takeSession(team, bill, a));
    none = !Object.keys(load(team).subs).length;
    if (!none) all = await endSubs(team, 'ended', got);
  });
  const c = await cancels(team, { all: true }), mine = id => !!load(team).subs[id];
  return { all: all && !c.refused.length, done: c.done.filter(mine), left: c.left, none };
}
// The owner's wind-down (admin.mjs `wind-down`, team.mjs windingDown()): as the admin's own end, every subscription
// is cancelled before the team goes: a payment whose event has not come is looked for and taken first, Stripe is asked
// about each, and each that runs on is cancelled, what was paid for time not used going on the owner's list (`wind-down`).
// Once none is left the Meter forgets the team's subscriptions. A Buy page opened before the mark stays open at Stripe
// for 24 hours, and a payment made on it is an event the marked team refuses (`busy`): so, as on the deletion day, the
// wind-down waits until every such page has closed (`wait`), and then finds what was paid on it. → { all (false: one
// could not be cancelled), left, wait }.
export async function onWindDown(team) {
  const mark = team.kv.get('down') || {}, held = heldUntil(team, mark.at || team.now());
  if (held > team.now()) return { all: true, left: [], wait: held };
  const found = await askClaims(team, { force: true }), got = await endAsk(team);
  for (const a of found) Object.assign(got, a.got || {});
  let all = true;
  await team.object.serial(async () => {
    for (const a of found) await change(team, bill => takeSession(team, bill, a));
    if (Object.keys(load(team).subs).length) all = await endSubs(team, 'wind-down', got);
  });
  const c = await cancels(team, { all: true });
  if (!c.left.length) await meter(team.env, 'sub-drop', { tid: team.tid }).catch(() => null);
  return { all: all && !c.refused.length, left: c.left };
}
// …and once the log has taken the `end` entry (in the queue): the Meter forgets its subscriptions; when one could not
// be cancelled the admin is emailed, if the day's notices have a place; with none the email does not go (the team
// cannot wait for tomorrow), and the log says so as the deletion day's does.
export async function onEnded(team, { all, none }) {
  if (none) return;
  if (!all) console.error('org subscription-outlives-team ' + team.tid);
  await meter(team.env, 'sub-drop', { tid: team.tid }).catch(() => null);
  if (all) return;
  // Nobody but the buyer can stop what is still being charged: the admin is told how, now (the team's queue goes with it).
  const to = await team.adminAddress(), share = to ? await meter(team.env, 'mail-take', { cls: 'notice', kind: 'deleted' }).catch(() => null) : null;
  if (share && share.status === 200 && share.body.ok) await send(team.env, { to, ...noticeMail('deleted', { byAdmin: true }), key: 'vdex-org-charged-' + team.tid });
  else if (to) console.error('org alarm deleted-untold ' + team.tid); // no place for it today, and the team cannot wait: the log says the admin was not told, as on the deletion day
}
// A Checkout Session, asked of Stripe by its id (outside the team's queue): is it a payment for this team? If it is,
// Stripe is also asked for its subscription, and for every base the team has that is not over, so that it is judged
// against what they are now.
export async function askSession(team, id) {
  const s = shop(team.env), cs = await stripe(team.env, 'checkout/sessions/' + encodeURIComponent(id));
  if (!cs || cs.status !== 'complete' || cs.mode !== 'subscription') return { ignored: 'not-complete' };
  const kind = s.links[cs.payment_link], ref = parseRef(cs.client_reference_id), sub = idOf(cs.subscription);
  if (!kind || !ref || ref.tid !== team.tid || !SUB.test(sub)) return { ignored: 'not-ours' };
  const subs = load(team).subs, others = kind === 'base' ? Object.keys(subs).filter(x => x !== sub && subs[x].kind === 'base' && (!OVER.includes(subs[x].status) || subs[x].gone)) : [];
  return { kind, ref, sub, created: Number(cs.created) * 1000, got: await ask(team, [sub, ...others]) };
}
// …and judged, in the queue. Counted once (§12.3): it came through one of the two links, names this team and a
// ticket this team issued and saw used not more than 48 hours before the session was made, and that ticket has paid
// for nothing else. A session that is not counted, or a base that arrives while another holds, pays for nothing:
// its subscription is cancelled at once.
export async function takeSession(team, bill, a) {
  if (a.ignored) return { ignored: a.ignored };
  const { kind, ref, sub, got } = a, fresh = !bill.subs[sub], row = rows(team, 'SELECT kind, used FROM tickets WHERE id = ?', ref.id)[0];
  const others = { ...got }; delete others[sub]; keep(team, bill, others);
  if (fresh) {
    if (!got[sub].s) refuse('server'); // Stripe showed the session and not its subscription: the event comes again
    // (a ticket never taken to /org/buy has no time of use, so no session is within 48 hours of it)
    const good = !!row && row.kind === 'buy:' + kind && a.created <= row.used + LIMITS.ticketKeptHours * HOUR;
    const second = good && kind === 'base' && Object.keys(bill.subs).some(id => holds(bill, id, bill.subs[id]));
    // Seats past the most a team counts add nothing: a purchase that would take it past them pays for nothing.
    const past = good && kind === 'seats' && extraSeats(bill, clock(team), sub) + readSub(got[sub].s).qty > seatsMax();
    const room = good && isAddon(kind) && storageOf(bill, clock(team), sub, true) + ADDON.sizes[kind] * readSub(got[sub].s).qty > limit('storageAddGiB'); // (idea 24)
    // Enterprise (B6) is added to a team whose base counts, once: a second beside one that counts, or one that comes
    // when no base does, pays for nothing.
    const ent2 = good && isEnt(kind) && !!entLive(bill, clock(team), sub), lone = good && isEnt(kind) && !ent2 && !baseLive(bill, clock(team));
    if (!good || second || past || room || ent2 || lone) {
      const why = second ? 'second-base' : past ? 'seats-max' : room ? 'storage-max' : ent2 ? 'second-ent' : lone ? 'ent-alone' : 'no-ticket';
      console.warn('org webhook ' + why + ' ' + team.tid);
      await unpay(team, sub, got[sub].s, why);
      if (second || past || room || ent2 || lone) team.sql.exec('UPDATE tickets SET kind = ? WHERE id = ?', 'void:' + sub, ref.id); // its ticket is spent all the same
      return { ignored: why };
    }
  }
  // Stripe's later events carry no reference of ours: the Meter keeps which team a subscription belongs to (§10.6).
  const noted = await meter(team.env, 'sub-set', { id: sub, tid: team.tid, kind });
  if (noted.status !== 200) refuse('server');
  if (fresh) bill.subs[sub] = { kind };
  keep(team, bill, { [sub]: got[sub] });
  // An older base whose payment was refunded in full, and which Stripe still runs, would be charged again at its next
  // period for a team that now has another: it pays for nothing from here on, and nothing is owed for it. It goes in
  // the cancellation queue (tried again until Stripe answers, and put there again each time the new base is taken, so
  // one that Stripe would not cancel the first time is tried again); once Stripe has cancelled it the team's record
  // shows it ended. One that was in doubt (Stripe showed nothing of it, and so answers its cancellation 404, which
  // counts as done) is over then, and holds no deletion; it is taken as ended (`gone`), so the deletion day asks about
  // it once more (rulings-7, 6).
  if (kind === 'base') for (const id of Object.keys(bill.subs)) {
    const o = bill.subs[id];
    if (id !== sub && o.kind === 'base' && PAYING.includes(o.status) && !o.cancelAtEnd && refunded(bill, id, o)) await stop(team, id, 'refunded', null, false, true);
  }
  if (!fresh) return { sub: kind };
  // Only now, with Stripe's answer in hand, is the ticket spent: it has paid for this, and pays for nothing else. (Had
  // Stripe not answered, nothing above is kept, and the event comes again to a ticket that is still good.)
  team.sql.exec('UPDATE tickets SET kind = ? WHERE id = ?', 'paid:' + sub, ref.id);
  return { sub: kind };
}
// A ticket was used at /org/buy and no payment has come for it: the event may have been lost, so Stripe is asked for
// the payments made through that link since. At most once a minute for a team. → the sessions found, for takeSession.
const claimed = new WeakMap();
const waiting = (team, t) => rows(team, "SELECT id, kind, used FROM tickets WHERE kind >= 'buy:' AND kind < 'buy;' AND used > ?", t - LIMITS.ticketKeptHours * HOUR); // (a range, so the index tickets_kind finds them)
export async function askClaims(team, { force = false } = {}) {
  const t = team.now(), open = waiting(team, t), s = shop(team.env), found = [];
  if (!open.length || !s.key || (!force && t - (claimed.get(team.object) || 0) < MIN)) return found;
  claimed.set(team.object, t);
  for (const kind of [...new Set(open.map(r => r.kind.slice(4)))]) for (const link of Object.keys(s.links).filter(l => s.links[l] === kind)) {
    const since = Math.floor(Math.min(...open.map(r => r.used)) / 1000) - 60;
    for (let pages = 0, after = ''; pages < 5; pages++) { // Stripe lists the newest first, 100 at a time
      const list = await stripe(team.env, 'checkout/sessions?payment_link=' + encodeURIComponent(link) + '&status=complete&limit=100&created[gte]=' + since + (after ? '&starting_after=' + encodeURIComponent(after) : '')), data = (list && list.data) || [];
      for (const cs of data) { const ref = parseRef(cs.client_reference_id); if (ref && open.some(r => r.id === ref.id) && typeof cs.id === 'string') found.push(await askSession(team, cs.id)); }
      if (!list || !list.has_more || !data.length) break;
      after = String(data[data.length - 1].id);
    }
  }
  return found;
}
// The purchases begun before a day (a ticket taken to /org/buy) that may still be on Stripe's page: until when.
export const heldUntil = (team, before) => Math.max(0, ...rows(team, "SELECT used FROM tickets WHERE kind >= 'buy:' AND kind < 'buy;' AND used > 0 AND used < ?", before).map(r => r.used + HOLD));
// When a used ticket first asks Stripe by itself: 5 minutes after its use. After that it asks whenever the team's
// alarm runs for anything, and whenever the admin looks at billing.
export function nextClaim(team, t) {
  const times = waiting(team, t).map(r => r.used + CLAIM_AFTER).filter(x => x > t);
  return times.length ? Math.min(...times) : null;
}

/* ------------------------------------- calls into the team's own object ------------------------------------- */
// An event is counted once, by its id (kept 30 days), and noted only when it has been dealt with: a failure before
// that answers Stripe with an error, and Stripe sends the event again.
const seen = (team, ev) => !!ev && rows(team, 'SELECT 1 AS x FROM events WHERE id = ?', String(ev)).length > 0;
const markSeen = (team, ev) => { if (ev) team.sql.exec('INSERT OR REPLACE INTO events VALUES (?, ?)', String(ev), team.now()); };
const once = (team, b, fn) => team.object.serial(async () => {
  if (team.state && team.state.ended) refuse('ended'); // its admin deleted it: for the days its log is still kept it takes nothing
  if (seen(team, b.ev)) return { ok: true, again: true };
  const out = await change(team, fn);
  markSeen(team, b.ev);
  return { ok: true, ...out };
});
// An event's work, in two steps: Stripe is asked first, outside the queue; then, in the queue, its answer is kept.
// What the queue decided to cancel is cancelled once it has let go, before Stripe is answered.
const event = async (team, b, asking, fn) => {
  if (team.state && team.state.ended) refuse('ended');
  if (seen(team, b.ev)) return { ok: true, again: true };
  const got = await asking();
  try { return await once(team, b, bill => fn(bill, got)); } finally { await cancels(team).catch(() => null); }
};
// Why no base may be bought now ('' when one may): one is paid for and runs on (`paid`), or one can still be paid
// for at Link, where it was bought (`link`).
function noBase(team) {
  const bill = load(team), t = clock(team), held = Object.keys(bill.subs).filter(id => holds(bill, id, bill.subs[id]));
  return !held.length ? '' : held.some(id => live(bill, id, bill.subs[id], t)) ? 'paid' : 'link';
}
export const calls = {
  // POST /org/t/:t/buy { kind } → { url }: a purchase ticket, for the admin (§12.3).
  async buyTicket(team, b) {
    const kind = b.kind; if (kind !== 'base' && kind !== 'seats' && !isAddon(kind) && !isEnt(kind)) refuse('bad-request');
    if (!shop(team.env).sells(kind)) refuse('not-ready');
    const v = view(team), paying = v.state === 'paid' || v.state === 'late', why = kind === 'base' ? noBase(team) : '';
    if (why) refuse('bad-request', { why });                                        // never a second subscription beside one that runs on, or that can still be paid for
    if ((kind === 'seats' || isAddon(kind) || isEnt(kind)) && !paying) refuse('bad-request', { why: 'base-first' }); // seats (and storage, and Enterprise) are added to a team that is paid for
    if (isAddon(kind)) addonMay(team, kind); // (idea 24)
    if (isEnt(kind) && entLive(load(team), clock(team))) refuse('bad-request', { why: 'ent-held' }); // one Enterprise subscription at a time (B6)
    if (kind === 'seats' && extraSeats(load(team), clock(team)) >= seatsMax()) refuse('bad-request', { why: 'seats-max' }); // it counts all the extra seats it may
    // Each Add seats is a subscription of its own, and deleting the team cancels each: a team holds so many at most,
    // counting those it may still be paying for at Stripe's page (a ticket used, no payment yet) (review 24).
    if (kind === 'seats' && Object.values(load(team).subs).filter(s => s.kind === 'seats' && !OVER.includes(s.status)).length + waiting(team, team.now()).filter(r => r.kind === 'buy:seats').length >= limit('seatSubsMax')) refuse('bad-request', { why: 'seat-subs' });
    // One unused ticket of a kind at a time (a new one replaces it), and so many a day: each is a row kept 48 hours.
    const t = team.now(), id = randomId(12), until = t + LIMITS.buyTicketMinutes * MIN, d = team.object.daily();
    if ((d.buy || 0) >= limit('buyTicketsDay')) refuse('busy', { retry: untilTomorrow(t) });
    team.sql.exec('DELETE FROM tickets WHERE kind = ? AND used = 0', 'buy:' + kind);
    team.ticket('buy:' + kind, id, until); d.buy = (d.buy || 0) + 1; team.object.put('daily', d);
    return { url: '/org/buy?p=' + (await signTicket(team.env, 'buy', { t: team.tid, k: kind, id, until })) };
  },
  // GET /org/buy (the Worker has checked the ticket's signature and its 10 minutes): the ticket is one this team
  // issued. Its first use is noted: from then its id counts for 48 hours. It is for one payment only: once a payment
  // under it has been taken it sends nobody on to Stripe again (`done`), and neither does a ticket for a base while
  // one holds (the admin tapped Buy twice, and has paid).
  async buyUse(team, b) {
    const t = team.now(), id = String(b.id), row = rows(team, 'SELECT kind, used FROM tickets WHERE id = ?', id)[0];
    if (row && /^(paid|void):/.test(row.kind)) return { stop: 'done' };
    if (!row || row.kind !== 'buy:' + b.kind) refuse('not-found');
    const why = b.kind === 'base' ? noBase(team) : ''; if (why) return { stop: why };
    if (isEnt(b.kind) && entLive(load(team), clock(team))) return { stop: 'ent' }; // (B6: Enterprise is paid for already)
    if (!row.used) { team.sql.exec('UPDATE tickets SET used = ?, exp = ? WHERE id = ?', t, t + TICKET_KEPT, id); await team.setAlarm(real(team, t + CLAIM_AFTER)); }
    return { email: (await team.adminAddress()) || '' };
  },
  // GET /org/t/:t/billing. The admin's look also asks Stripe for a payment whose event has not come. Each payment found
  // is taken by itself, so one that fails (Stripe not answering) takes nothing away from another that was taken.
  async billing(team, b, me) {
    if (me.admin && waiting(team, team.now()).length) { const found = await askClaims(team).catch(() => []); for (const a of found) await team.object.serial(() => change(team, bill => takeSession(team, bill, a))).catch(() => {}); if (found.length) await cancels(team).catch(() => null); }
    return { billing: deviceBilling(team, { admin: me.admin, store: me.kind === 'play' || me.kind === 'ios' }) };
  },
  // checkout.session.completed (or a session found by another road): the session is read back and judged there.
  checkout: (team, b) => event(team, b, () => askSession(team, String(b.session)), (bill, a) => takeSession(team, bill, a)),
  // invoice.* and customer.subscription.*: Stripe is asked what the subscription is now.
  subscription: (team, b) => event(team, b, () => (load(team).subs[b.sub] ? ask(team, [b.sub]) : null), async (bill, got) => {
    if (!bill.subs[b.sub]) return { ignored: 'not-ours' };
    if (!got) refuse('server'); // the team came to know it while Stripe was being asked: the event comes again
    keep(team, bill, got); return {};
  }),
  // charge.refunded in full, and a dispute's events (never an inquiry's): a mark against the invoice that payment paid.
  // The Worker found this team by the subscription (the Meter's index, written as its checkout was taken). If the team
  // does not know the subscription yet, the checkout's own read of Stripe has not got through: the refusal `server`
  // has Stripe send the event again, so no refund or dispute is lost in that gap.
  undo: (team, b) => event(team, b, () => (load(team).subs[String(b.sub)] ? ask(team, [String(b.sub)]) : null), async (bill, got) => {
    const sub = String(b.sub), inv = String(b.invoice);
    if (!bill.subs[sub] || !got) refuse('server');
    keep(team, bill, got);
    const u = bill.undone[inv] || { sub, until: Number(b.until) || bill.subs[sub].until || 0, refund: false, open: [], lost: [], won: [] };
    if (b.refund) u.refund = true;
    else {
      // A dispute stands against the payment (`open` while it is argued, then `lost`) until it is won, and only ever
      // moves that one way. One that was lost may still be won (Stripe's "late win": the money comes back, and the
      // payment counts again from that event). One that is won stays won: a late or repeated event of its open
      // days, or its "lost", changes nothing.
      const d = String(b.dispute), add = list => (list.includes(d) ? list : [...list, d]), lost = u.lost || [];
      if (b.how === 'won') { u.open = u.open.filter(x => x !== d); u.lost = lost.filter(x => x !== d); u.won = add(u.won); }
      else if (u.won.includes(d)) { /* won stays won */ }
      else if (b.how === 'lost') { u.open = u.open.filter(x => x !== d); u.lost = add(lost); }
      else if (!lost.includes(d)) u.open = add(u.open);
    }
    bill.undone[inv] = u;
    return {};
  }),
};

/* ------------------------------------------------------ routes ------------------------------------------------------ */
const page = (status, title, words) => plainPage(status, title, `<h1>${title}</h1><p>${words}</p>`);
// GET /org/price: both prices (and Enterprise's, a month, while it is on sale: B6), with the total for the request's country where the law asks for it up front (§12.6).
export async function price(request, env) {
  if (!shop(env).sells('base')) return no('not-ready');
  const country = /^[A-Z]{2}$/.test(String(request.cf && request.cf.country)) ? request.cf.country : '';
  const one = amount => ({ price: amount.toFixed(2), taxed: withTax(country, amount) });
  return reply({ currency: BILLING.currency, country, base: one(BILLING.basePrice), seat: one(BILLING.seatPrice), storage: Object.fromEntries(Object.keys(ADDON.prices).filter(k => shop(env).sells(k)).map(k => [k, one(ADDON.prices[k])])), ...(shop(env).sells(ENTERPRISE.kind) ? { ent: one(ENTERPRISE.price) } : {}) }, 200, { 'Cache-Control': 'private, max-age=300' }); // it differs by country: never kept by a cache between people
}
// POST /org/t/:t/buy. Never in the Play and iPhone apps (§12.9), whatever ORG_APPS says.
export async function buyTicket(request, env, ctx, info) {
  const b = await readJson(request);
  if (info.auth.kind === 'play' || info.auth.kind === 'ios') refuse('apps');
  const r = await info.hook('buyTicket', { kind: b.kind }, 'admin');
  return reply(r.body, r.status);
}
// GET /org/buy?p=<ticket> → 302 to the Payment Link. A person's browser comes here, so a refusal is a page.
const STOPS = {
  __proto__: null,
  done: ['This payment is done.', 'Nothing more was charged. Go back to Vdex and open Team.'],
  paid: ['This team is paid for', 'Nothing was charged: its subscription runs on. Go back to Vdex and open Team.'],
  link: ['This payment can still be completed', 'Your payment can still be completed at Link, where you paid. Do that instead of paying again.'],
  ent: ['This team is on Enterprise already', 'Nothing was charged: its Enterprise subscription runs on. Go back to Vdex and open Team.'],
};
export async function buy(request, env, ctx, info) {
  const s = shop(env);
  if (!s.sells('base') && !s.sells('seats')) return no('not-ready');
  const v = await readTicket(env, 'buy', info.url.searchParams.get('p') || '');
  const gone = () => page(404, 'This link does not work', 'Go back to Vdex, open Team and choose Buy again.');
  if (!v || typeof v.t !== 'string' || typeof v.id !== 'string' || (v.k !== 'base' && v.k !== 'seats' && !isAddon(v.k) && !isEnt(v.k)) || !Number.isFinite(v.until)) return gone();
  if (!(now() < v.until)) return page(410, 'This link has run out', 'It worked for 10 minutes. Nothing was charged. Go back to Vdex, open Team and choose Buy again.');
  if (!s.sells(v.k) || (await mayCancel(env)) === 'no') return page(503, 'Not on sale just now', 'Nothing was charged. Try again later.');
  const r = await inTeam(env, v.t, 'hook', { x: { tid: v.t }, b: { id: v.id, kind: v.k }, p: { name: 'buyUse', auth: '' } });
  if (r.status !== 200) return gone();
  if (r.body.stop) return page(409, ...STOPS[r.body.stop]);
  const to = new URL(s[v.k]);
  to.searchParams.set('client_reference_id', v.t + v.id);
  if (r.body.email) to.searchParams.set('prefilled_email', r.body.email);
  return new Response(null, { status: 302, headers: { Location: to.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
// GET /org/t/:t/billing → §12.5's state, as this device is shown it (deviceBilling: `sell`, and Stripe's ids only
// where they may go).
export async function billingRoute(request, env, ctx, info) {
  const r = await info.hook('billing', {}, 'device');
  return reply(r.status === 200 ? r.body.billing : r.body, r.status);
}

// A team's answer to a call made for an event. A team that is not there (an id that never was one, or a team that
// has been deleted) is nothing to do; anything else that is not an answer goes back to Stripe as an error, so the
// event comes again. An event for a deleted team is logged.
const call = async (env, tid, name, b) => {
  const r = await inTeam(env, tid, 'hook', { x: { tid }, b, p: { name, auth: '' } });
  if (r.status === 200) return r.body;
  if (r.status === 410) { console.error('org webhook team-ended ' + tid); return { ignored: 'no-team' }; }
  // A team the server cannot find (an id that is no team: a forged reference, or every team after a place was changed)
  // is never a reason to cancel what was paid: only one that is gone is. The owner is told by the log.
  if (r.status === 403 || r.status === 404) { console.error('org webhook team-unknown ' + tid); return { ignored: 'unknown-team' }; }
  return refuse(r.body && r.body.error === 'not-ready' ? 'not-ready' : 'server');
};
// Which team a subscription belongs to: the Meter's index, written when its checkout completed. With no entry (the
// checkout's own event has not come yet, or never will) the subscription's Checkout Session is asked of Stripe, and
// judged by the team it names exactly as its own event would have been.
async function teamOfSub(env, sub) {
  const known = await meter(env, 'sub-get', { id: sub });
  if (known.status === 200) return known.body.tid;
  if (known.status !== 404) refuse('server');
  const list = await stripe(env, 'checkout/sessions?subscription=' + encodeURIComponent(sub) + '&limit=3');
  for (const cs of (list && list.data) || []) {
    const ref = parseRef(cs.client_reference_id);
    if (!ref || typeof cs.id !== 'string') continue;
    const r = await call(env, ref.tid, 'checkout', { session: cs.id });
    if (r.sub) return ref.tid;
    if (r.ignored === 'no-team') await orphan(env, ref.tid, cs.id);
  }
  return null;
}
// A payment that names a team that is gone (deleted, or never there) pays for nothing: its subscription is cancelled
// at once, and what was paid goes on the owner's list. The session is read back from Stripe first, as a team would.
async function orphan(env, tid, session) {
  const s = shop(env), cs = await stripe(env, 'checkout/sessions/' + encodeURIComponent(session));
  if (!cs || cs.status !== 'complete' || cs.mode !== 'subscription') return { ignored: 'not-complete' };
  const ref = parseRef(cs.client_reference_id), sub = idOf(cs.subscription);
  if (!s.links[cs.payment_link] || !ref || ref.tid !== tid || !SUB.test(sub)) return { ignored: 'not-ours' };
  const cur = await subscription(env, sub);
  if (cur && !OVER.includes(String(cur.status))) { const r = readSub(cur); await stopNow(env, tid, sub, 'gone', r.money, !!(r.money && r.money.amount > 0)); }
  return { ignored: 'no-team' };
}
const SUB_EVENTS = ['invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed'];
const PAY_EVENTS = ['charge.refunded', 'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated', 'charge.dispute.closed'];
// What a dispute's own status says of the payment, whichever of its events carries it. An inquiry (Stripe's statuses
// that begin `warning_`: the bank is only asking, and no money has moved) is not among them and changes nothing. If
// it becomes a dispute, the same dispute comes again with `needs_response` (in charge.dispute.funds_withdrawn, when
// the money is taken back, and in charge.dispute.updated), and is taken then. A dispute that was lost and is won
// after all comes again as `won` (in charge.dispute.funds_reinstated, when the money comes back).
const DISPUTE = { __proto__: null, needs_response: 'open', under_review: 'open', lost: 'lost', won: 'won' }; // (lost stands against the payment as an open one does; the money is the buyer's again, so the team may buy anew)
// POST /org/stripe-webhook. Taken in whatever ORG says, so no payment, refund or cancellation is lost while the
// server is closed (§10.11). The signature is checked before any object is called. Answered 200 only once the team
// has stored the event; an event that is not about a team of ours is answered 200 and left alone.
export async function webhook(request, env) {
  const s = shop(env);
  if (!s.hook || !(await ready(env))) return no('not-ready');
  const ev = await stripeEvent(await readText(request, 1024 * 1024), request.headers.get('Stripe-Signature'), s.hook);
  if (!ev) return no('unauthorised');
  // A key of the other mode (a sandbox key beside live events, or the other way round) is shown none of what the
  // events are about: it is refused here, and never read as so many cancellations.
  const mode = /^[rs]k_live_/.test(s.key) ? true : /^[rs]k_test_/.test(s.key) ? false : null;
  if (mode !== null && typeof ev.livemode === 'boolean' && ev.livemode !== mode) { console.error('org webhook mode'); return no('not-ready'); }
  const o = ev.data && ev.data.object, type = String(ev.type || ''), id = ev.id;
  if (typeof id !== 'string' || !/^evt_[A-Za-z0-9_]{6,250}$/.test(id) || !o || typeof o !== 'object') { console.error('org webhook shape'); return reply({ ok: true, ignored: 'shape' }); } // a "thin" event: the endpoint must send snapshots
  let out = { ignored: 'type' };
  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    const ref = parseRef(o.client_reference_id);
    out = !ref || typeof o.id !== 'string' ? { ignored: 'not-ours' } : await call(env, ref.tid, 'checkout', { ev: id, session: o.id }); // the team it names reads the session back and judges it
    if (out.ignored === 'no-team') out = await orphan(env, ref.tid, o.id);
  } else if (SUB_EVENTS.includes(type)) {
    const sub = type.startsWith('invoice.') ? subOfInvoice(o) : idOf(o);
    const tid = SUB.test(sub) ? await teamOfSub(env, sub) : null;
    out = tid ? await call(env, tid, 'subscription', { ev: id, sub }) : { ignored: 'not-ours' };
  } else if (PAY_EVENTS.includes(type)) out = await undone(env, id, type, o);
  return reply({ ok: true, ...out });
}
// A refund or a dispute names a payment, not an invoice (newer versions of Stripe's API took `invoice` off the charge
// and the payment intent). The invoice is found through /v1/invoice_payments, which lists the invoice payments of a
// payment intent and which a restricted key may read with "Invoices: Read"; the invoice then names its subscription.
// A part refund changes nothing (§12.5). The licence's own payments have no invoice, and are left alone here.
async function undone(env, ev, type, o) {
  const refund = type === 'charge.refunded', pi = idOf(o.payment_intent);
  if (refund && o.refunded !== true) return { ignored: 'part-refund' };
  if (!/^pi_[A-Za-z0-9_]{6,250}$/.test(pi)) return { ignored: 'no-payment' };
  const what = refund ? { refund: true } : { dispute: String(o.id), how: DISPUTE[String(o.status)] || '' };
  if (!refund && (!/^d[pu]_[A-Za-z0-9]{6,250}$/.test(what.dispute) || !what.how)) return { ignored: 'no-dispute' };
  const list = await stripe(env, 'invoice_payments?payment[type]=payment_intent&payment[payment_intent]=' + encodeURIComponent(pi) + '&limit=10');
  let out = { ignored: 'not-ours' };
  for (const invoice of [...new Set(((list && list.data) || []).map(p => idOf(p.invoice)).filter(x => /^in_[A-Za-z0-9_]{6,250}$/.test(x)))].slice(0, 5)) {
    const inv = await stripe(env, 'invoices/' + encodeURIComponent(invoice)), sub = subOfInvoice(inv);
    const tid = SUB.test(sub) ? await teamOfSub(env, sub) : null;
    if (tid) out = await call(env, tid, 'undo', { ev: ev + ':' + invoice, invoice, sub, until: periodEnd(inv), ...what });
  }
  return out;
}

/* ------------------------------------------- extra storage (idea 24) ------------------------------------------- */
// The extra storage a team counts, in GiB: the size of each storage subscription that counts, times its quantity
// (`but`: leaving that one out), at most LIMITS.storageAddGiB (`whole`: without that most, for a purchase's check).
// A purchase that would take the team past it pays for nothing (takeSession), as for seats.
const GiB = 1024 ** 3;
function storageOf(bill, t, but = '', whole = false) {
  const n = Object.entries(bill.subs).reduce((g, [id, s]) => g + (id !== but && isAddon(s.kind) && live(bill, id, s, t) ? ADDON.sizes[s.kind] * (s.qty || 0) : 0), 0);
  return whole ? n : Math.min(limit('storageAddGiB'), n);
}
// Add storage may be sold now: the team counts less than the most, and holds fewer storage subscriptions than its
// limit, counting those it may still be paying for at Stripe's page (a ticket used, no payment yet).
function addonMay(team, kind) {
  const bill = load(team), t = clock(team);
  if (storageOf(bill, t, '', true) + ADDON.sizes[kind] > limit('storageAddGiB')) refuse('bad-request', { why: 'storage-max' });
  const held = Object.values(bill.subs).filter(s => isAddon(s.kind) && !OVER.includes(s.status)).length + waiting(team, team.now()).filter(r => isAddon(r.kind.slice(4))).length;
  if (held >= limit('storageSubsMax')) refuse('bad-request', { why: 'storage-subs' });
}
