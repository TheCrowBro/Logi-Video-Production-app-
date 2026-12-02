// Vdex for Organisations, the server: paying for a team (docs/organisations-design.md §12). Two Stripe Payment Links
// sell it: the base subscription (the admin and 10 seats, a year), and extra seats (a subscription of its own for each
// purchase). Nothing is ever written to Stripe from here: the server reads, with a restricted key of its own.
//
//   ORG_BUY_URL, ORG_SEATS_URL   the two Payment Links' addresses (https://buy.stripe.com/…)
//   ORG_PAYMENT_LINKS            base=plink_…,seats=plink_…: only payments made through these count
//   ORG_STRIPE_SECRET_KEY        a restricted key: Checkout Sessions, Subscriptions and Invoices, read only
//   ORG_STRIPE_WEBHOOK_SECRET    the signing secret (whsec_…) of the endpoint /org/stripe-webhook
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
// answers, so events late, twice, out of order or missing end in the state Stripe's own subscription shows. Two
// things have no subscription to ask: a refund in full and a dispute. They are kept as marks against the invoice
// they undo (a refund for good; a dispute until it is won), and a mark only ever moves one way, so their order
// changes nothing either.
//
// What a team keeps (its own storage, key `bill`): its trial's end, each subscription as Stripe last showed it, the
// marks, and the days that follow (read-only since, the deletion day, more members than seats since). The state a
// device is shown is worked out from those and the clock each time it is asked (view()).
import { BILLING, LIMITS, filesQuota, textQuota } from '../../js/org/proto.js';
import { withTax } from '../../js/tax.js';
import { now, DAY, conf, limit, reply, no, refuse, ready, same, meter, team as inTeam, signTicket, readTicket, randomId } from './secrets.mjs';
import { readText, readJson } from './router.mjs';
import { plainPage } from './mail.mjs';

const HOUR = 3600e3, MIN = 60e3;
// The API version every read asks for, so an answer's shape does not follow the account's own setting. From this
// version on a subscription's period is on its items, an invoice names its subscription under `parent`, and a payment
// finds its invoice through /v1/invoice_payments (a charge and a payment intent no longer name one).
const STRIPE_VERSION = '2025-03-31.basil';
export const PAYING = ['active', 'trialing', 'past_due']; // Stripe's states in which a subscription is still being paid for
export const OVER = ['canceled', 'incomplete_expired'];   // …and those it never comes back from
const TICKET_KEPT = 5 * DAY;                       // a used ticket's row outlives Stripe's three days of sending an event again
const CLAIM_AFTER = 5 * MIN;                       // how long after a ticket's use, with no payment yet, the team asks Stripe itself
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const idOf = v => (typeof v === 'string' ? v : v && typeof v.id === 'string' ? v.id : '');
const rows = (team, q, ...a) => [...team.sql.exec(q, ...a)];

/* ------------------------------------------------ what is for sale ------------------------------------------------ */
export function shop(env) {
  const links = {}; // a Payment Link's id → what it sells
  for (const part of String(conf(env, 'ORG_PAYMENT_LINKS') || '').split(',')) { const m = /^\s*(base|seats)\s*=\s*(plink_[A-Za-z0-9]{6,250})\s*$/.exec(part); if (m) links[m[2]] = m[1]; }
  const address = name => { const u = String(conf(env, name) || '').trim(); return /^https:\/\/[^/\s?#]+\/\S*$/.test(u) ? u : ''; };
  const s = { links, base: address('ORG_BUY_URL'), seats: address('ORG_SEATS_URL'), key: String(conf(env, 'ORG_STRIPE_SECRET_KEY') || '').trim(), hook: String(conf(env, 'ORG_STRIPE_WEBHOOK_SECRET') || '').trim() };
  s.sells = kind => !!(s[kind] && s.key && s.hook && Object.values(links).includes(kind));
  return s;
}
// <team id><ticket id>, as it comes back on a Checkout Session.
const REF = /^(t_[A-Za-z0-9_-]{22})([A-Za-z0-9_-]{16})$/;
const parseRef = text => { const m = REF.exec(String(text || '')); return m ? { tid: m[1], id: m[2] } : null; };

/* ----------------------------------------------------- Stripe ----------------------------------------------------- */
// One read. null: Stripe has no such thing. Anything else that is not an answer is a refusal (`server`, or `not-ready`
// without the key), which a webhook passes back so that Stripe sends its event again.
export async function stripe(env, path) {
  const key = shop(env).key; if (!key) refuse('not-ready');
  let res = null; try { res = await fetch('https://api.stripe.com/v1/' + path, { headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': STRIPE_VERSION } }); } catch { /* not reached */ }
  if (res && res.status === 404) return null;
  if (!res || !res.ok) { console.error('org stripe ' + (res ? res.status : 'unreachable') + ' ' + path.split(/[/?]/)[0]); refuse('server'); } // which kind of thing was asked for, never which one
  return res.json();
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
function readSub(s) {
  const items = (s.items && Array.isArray(s.items.data) ? s.items.data : []);
  const until = Math.max(0, Number(s.current_period_end) || 0, ...items.map(i => Number(i.current_period_end) || 0)) * 1000;
  const qty = items.length ? items.reduce((n, i) => n + (Number.isInteger(i.quantity) && i.quantity > 0 ? i.quantity : 0), 0) : Number.isInteger(s.quantity) ? s.quantity : 1;
  return { status: String(s.status || ''), until, qty, cancelAtEnd: !!s.cancel_at_period_end || Number(s.cancel_at) > 0, endedAt: Number(s.ended_at) > 0 ? s.ended_at * 1000 : null };
}
const subOfInvoice = inv => idOf(inv && inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || idOf(inv && inv.subscription);
const periodEnd = inv => Math.max(0, ...((inv && inv.lines && Array.isArray(inv.lines.data) ? inv.lines.data : []).map(l => Number(l && l.period && l.period.end) || 0))) * 1000;

/* -------------------------------------------- a team's own record -------------------------------------------- */
const held = new WeakMap(); // a Team object → its record, read once
export function load(team) {
  let bill = held.get(team.object);
  if (!bill) {
    bill = team.kv.get('bill');
    // A team starts on its 14-day trial; one that got no trial (its address had used it, or every place was taken)
    // starts unpaid, read-only, with 14 days to pay (§12.2). The days run from the server's own clock at the start.
    if (!bill) { const made = team.made || {}, at = made.at || team.now(); bill = { v: 1, trial: !!made.trial, trialEnds: made.trial ? at + BILLING.trialDays * DAY : null, deleteOn: made.trial ? null : at + BILLING.unpaidDays * DAY, readonlySince: null, lateSince: null, subs: {}, undone: {}, told: {}, over: null }; }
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
  if (!p || t - p.at > MIN || t < p.at) { p = { at: t, since: team.object.kv('pausedAt') || 0 }; pauses.set(team.object, p); }
  return p.since ? Math.min(t, p.since) : t;
}
export const awake = (team, t) => pauses.set(team.object, { at: t, since: 0 }); // the open alarm has added the time: the clock runs again

/* ------------------------------------------------ what a team is ------------------------------------------------ */
// A refund stands for good; a dispute until it is won. A mark undoes the period its invoice paid for, and no later one.
const inForce = u => u.refund || u.open.length > 0 || u.lost.length > 0;
const marks = (bill, id) => Object.values(bill.undone).filter(u => u.sub === id && inForce(u));
const live = (bill, id, s) => PAYING.includes(s.status) && !marks(bill, id).some(u => u.until >= s.until);
const NEVER = ['', 'incomplete', 'incomplete_expired'];                // a subscription whose first payment never came
// §12.5's state. Asked on every request, so it only reads; the one thing it writes, once, is the day a team was first
// seen with more members than seats (the 14 days' notice of §12.8 runs from then).
export function view(team, { admin = false } = {}) {
  const bill = load(team), t = clock(team), c = team.counts(), subs = Object.entries(bill.subs);
  const base = subs.filter(([id, s]) => s.kind === 'base' && live(bill, id, s)), extra = subs.filter(([id, s]) => s.kind === 'seats' && live(bill, id, s));
  const good = base.filter(([, s]) => s.status !== 'past_due');
  const state = good.length ? 'paid' : base.length ? 'late' : bill.trialEnds && t < bill.trialEnds ? 'trial'
    : !bill.trialEnds && !subs.some(([, s]) => s.kind === 'base' && !NEVER.includes(s.status || '')) ? 'unpaid' : 'readonly';
  const paying = state === 'paid' || state === 'late', stopped = state === 'readonly' || state === 'unpaid';
  const top = (good.length ? good : base).sort((a, b) => b[1].until - a[1].until)[0];
  const seats = limit('baseSeats', BILLING.baseSeats) + Math.min(LIMITS.extraSeatsMax, extra.reduce((n, [, s]) => n + (s.qty || 0), 0)); // 10, and the seats of each seat subscription that is paid for
  const readonlySince = state === 'readonly' ? bill.readonlySince || (bill.trialEnds && bill.trialEnds <= t ? bill.trialEnds : t) : null;
  const deleteOn = !stopped ? null : bill.deleteOn || (state === 'unpaid' ? t : readonlySince) + (state === 'unpaid' ? BILLING.unpaidDays : BILLING.readonlyDays) * DAY;
  const isOver = !stopped && c.members > seats;
  if (isOver && !bill.over) { bill.over = { since: t, readonlyOn: t + BILLING.overSeatsNoticeDays * DAY }; save(team, bill); soon(team); }
  else if (!isOver && bill.over) { bill.over = null; delete bill.told.over0; delete bill.told.over11; delete bill.told.overOn; save(team, bill); }
  const out = { state, trialEnds: state === 'trial' ? bill.trialEnds : null, paidUntil: paying ? top[1].until : null, readonlySince, deleteOn, lateSince: state === 'late' ? bill.lateSince || t : null, seats, members: c.members, invitations: c.invitations };
  if (bill.over) out.over = { since: bill.over.since, readonlyOn: bill.over.readonlyOn };
  if (admin) { if (paying) out.base = { sub: top[0], cancelAtEnd: !!top[1].cancelAtEnd }; out.seatSubs = extra.map(([id, s]) => ({ sub: id, qty: s.qty, until: s.until })); } // Stripe's ids only for the admin
  return out;
}
export const billing = (team, { admin = false } = {}) => view(team, { admin });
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
  return { text: textQuota(v.state), files: filesQuota(v.state, v.seats - limit('baseSeats', BILLING.baseSeats)), requestsDay: LIMITS.requestsDay[paid ? 'paid' : v.state === 'readonly' ? 'readonly' : 'trial'] };
}

/* ---------------------------------------------- when something changes ---------------------------------------------- */
// The days that follow from what a team now is. Paying again clears the read-only day and the deletion day (decision
// 3); stopping sets them: read-only from the day the subscription ended (as Stripe dates it, when it does) or the day
// the trial ran out, deleted 183 days on; a team that never had a trial and never paid has its 14 days.
function follow(team, bill) {
  const t = clock(team), v = view(team), paying = v.state === 'paid' || v.state === 'late';
  if (paying) { bill.readonlySince = null; bill.deleteOn = null; bill.stop = null; bill.lw = null; bill.paying = true; }
  else if (v.state === 'trial') bill.paying = false;
  else if (bill.deleteOn === null || bill.deleteOn === undefined) { // it has just stopped: the days are set once, and stand until it pays
    const fromTrial = !bill.paying && !!bill.trialEnds && bill.trialEnds <= t;
    const ended = Math.max(0, ...Object.values(bill.subs).filter(s => s.kind === 'base').map(s => s.endedAt || 0));
    const since = bill.paying ? Math.min(t, ended || t) : fromTrial ? bill.trialEnds : t;
    bill.readonlySince = v.state === 'readonly' ? since : null;
    bill.deleteOn = since + (v.state === 'unpaid' ? BILLING.unpaidDays : BILLING.readonlyDays) * DAY;
    bill.stop = fromTrial ? 'trial' : 'sub'; bill.paying = false; bill.lw = null;
  }
  bill.lateSince = v.state === 'late' ? bill.lateSince || t : null;
  return v;
}
// Every change to a team's record goes through here, one at a time (the caller holds the team's queue): the change is
// made on a copy, so a refusal half way (Stripe not answering) leaves the team exactly as it was; then it is written
// once, and whoever must know is told: the team's sockets (a `bill` frame), the Meter (a trial's place is freed the
// day the team pays, decision 21; the team's kind decides its brakes), and the alarm, which sends the notices.
const whatMatters = bill => JSON.stringify(bill, (k, v) => (k === 'at' || k === 'tried' ? undefined : v));
export async function change(team, fn) {
  const state0 = view(team).state, was = JSON.stringify(load(team)), bill = JSON.parse(was);
  const out = await fn(bill);
  held.set(team.object, bill);
  const v = follow(team, bill);
  let free = false; if ((v.state === 'paid' || v.state === 'late') && bill.trial && !bill.freed) { bill.freed = true; free = true; }
  if (JSON.stringify(bill) === was) return out;
  save(team, bill);
  if (whatMatters(bill) === whatMatters(JSON.parse(was))) return out; // only when Stripe was last asked has changed: nobody need hear of that
  if (free) await meter(team.env, 'trial-end', { tid: team.tid }).catch(() => null);
  if ((v.state === 'paid' || v.state === 'late') && bill.lwOn) { bill.lwOn = null; save(team, bill); await meter(team.env, 'last-week', { tid: team.tid, until: 0 }).catch(() => null); }
  // A warning still waiting in the queue for a day with room is not sent once the team has paid.
  if (v.state === 'paid' && state0 !== 'paid') team.sql.exec("DELETE FROM mailq WHERE kind IN ('trial-ending', 'trial-ended', 'unpaid-ending', 'readonly', 'last-week', 'card-failing')");
  team.billingChanged(); soon(team);
  if (v.state !== state0) team.object.state.waitUntil(team.object.report().catch(() => {}));
  return out;
}
// Ask Stripe what these subscriptions are now, and keep its answer. One that Stripe no longer has is over.
export async function readSubs(team, bill, ids) {
  const t = clock(team);
  for (const id of ids) {
    const cur = bill.subs[id]; if (!cur) continue;
    const s = await stripe(team.env, 'subscriptions/' + encodeURIComponent(id));
    const next = s ? readSub(s) : { status: 'canceled', until: cur.until || 0, qty: cur.qty || 0, cancelAtEnd: false, endedAt: cur.endedAt || t };
    bill.subs[id] = { kind: cur.kind, ...next, at: t };
  }
}
// A Checkout Session, read back from Stripe by its id: is it a payment for this team? Counted once (§12.3).
async function takeSession(team, bill, id) {
  const s = shop(team.env), cs = await stripe(team.env, 'checkout/sessions/' + encodeURIComponent(id));
  if (!cs || cs.status !== 'complete' || cs.mode !== 'subscription') return { ignored: 'not-complete' };
  const kind = s.links[cs.payment_link], ref = parseRef(cs.client_reference_id), sub = idOf(cs.subscription);
  if (!kind || !ref || ref.tid !== team.tid || !/^sub_[A-Za-z0-9]{6,250}$/.test(sub)) return { ignored: 'not-ours' };
  const fresh = !bill.subs[sub], row = rows(team, 'SELECT kind, used FROM tickets WHERE id = ?', ref.id)[0];
  // (a ticket never taken to /org/buy has no time of use, so no session is within 48 hours of it)
  if (fresh && (!row || row.kind !== 'buy:' + kind || !(Number(cs.created) * 1000 <= row.used + LIMITS.ticketKeptHours * HOUR))) { console.warn('org webhook no-ticket ' + team.tid); return { ignored: 'no-ticket' }; }
  // Stripe's later events carry no reference of ours: the Meter keeps which team a subscription belongs to (§10.6).
  const noted = await meter(team.env, 'sub-set', { id: sub, tid: team.tid, kind });
  if (noted.status !== 200) refuse('server');
  if (fresh) bill.subs[sub] = { kind };
  await readSubs(team, bill, [sub]);
  // Only now, with Stripe's answer in hand, is the ticket spent: it has paid for this, and pays for nothing else. (Had
  // Stripe not answered, nothing above is kept, and the event comes again to a ticket that is still good.)
  if (fresh) team.sql.exec('UPDATE tickets SET kind = ? WHERE id = ?', 'paid:' + sub, ref.id);
  return { sub: kind };
}
// A ticket was used at /org/buy and no payment has come for it: the event may have been lost, so Stripe is asked for
// the payments made through that link since. At most once a minute for a team.
const claimed = new WeakMap();
const waiting = (team, t) => rows(team, "SELECT id, kind, used FROM tickets WHERE kind LIKE 'buy:%' AND used > ?", t - LIMITS.ticketKeptHours * HOUR);
export async function claim(team, bill, { force = false } = {}) {
  const t = team.now(), open = waiting(team, t), s = shop(team.env);
  if (!open.length || !s.key || (!force && t - (claimed.get(team.object) || 0) < MIN)) return;
  claimed.set(team.object, t);
  for (const kind of [...new Set(open.map(r => r.kind.slice(4)))]) for (const link of Object.keys(s.links).filter(l => s.links[l] === kind)) {
    const since = Math.floor(Math.min(...open.map(r => r.used)) / 1000) - 60;
    for (let pages = 0, after = ''; pages < 5; pages++) { // Stripe lists the newest first, 100 at a time
      const list = await stripe(team.env, 'checkout/sessions?payment_link=' + encodeURIComponent(link) + '&status=complete&limit=100&created[gte]=' + since + (after ? '&starting_after=' + encodeURIComponent(after) : '')), data = (list && list.data) || [];
      for (const cs of data) { const ref = parseRef(cs.client_reference_id); if (ref && open.some(r => r.id === ref.id) && typeof cs.id === 'string') await takeSession(team, bill, cs.id); }
      if (!list || !list.has_more || !data.length) break;
      after = String(data[data.length - 1].id);
    }
  }
}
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
const keep = (team, ev) => { if (ev) team.sql.exec('INSERT OR REPLACE INTO events VALUES (?, ?)', String(ev), team.now()); };
const once = (team, b, fn) => team.object.serial(async () => {
  if (team.state && team.state.ended) refuse('ended'); // its admin deleted it: for the days its log is still kept it takes nothing
  if (seen(team, b.ev)) return { ok: true, again: true };
  const out = await change(team, fn);
  keep(team, b.ev);
  return { ok: true, ...out };
});
export const calls = {
  // POST /org/t/:t/buy { kind } → { url }: a purchase ticket, for the admin (§12.3).
  async buyTicket(team, b) {
    const kind = b.kind; if (kind !== 'base' && kind !== 'seats') refuse('bad-request');
    if (!shop(team.env).sells(kind)) refuse('not-ready');
    const v = view(team, { admin: true }), paying = v.state === 'paid' || v.state === 'late';
    if (kind === 'base' && paying && !v.base.cancelAtEnd) refuse('bad-request', { why: 'paid' }); // never a second subscription beside one that runs on
    if (kind === 'seats' && !paying) refuse('bad-request', { why: 'base-first' });               // seats are added to a team that is paid for
    const t = team.now(), id = randomId(12), until = t + LIMITS.buyTicketMinutes * MIN;
    team.ticket('buy:' + kind, id, until);
    return { url: '/org/buy?p=' + (await signTicket(team.env, 'buy', { t: team.tid, k: kind, id, until })) };
  },
  // GET /org/buy (the Worker has checked the ticket's signature and its 10 minutes): the ticket is one this team
  // issued, and has paid for nothing yet. Its first use is noted: from then its id counts for 48 hours.
  async buyUse(team, b) {
    const t = team.now(), id = String(b.id), row = rows(team, 'SELECT kind, used FROM tickets WHERE id = ?', id)[0];
    if (!row || row.kind !== 'buy:' + b.kind) refuse('not-found');
    if (!row.used) { team.sql.exec('UPDATE tickets SET used = ?, exp = ? WHERE id = ?', t, t + TICKET_KEPT, id); await team.setAlarm(real(team, t + CLAIM_AFTER)); }
    return { email: (await team.adminAddress()) || '' };
  },
  // GET /org/t/:t/billing. The admin's look also asks Stripe for a payment whose event has not come.
  async billing(team, b, me) {
    if (me.admin && waiting(team, team.now()).length) await team.object.serial(() => change(team, bill => claim(team, bill))).catch(() => {});
    return { admin: me.admin, billing: view(team, { admin: me.admin }) };
  },
  // checkout.session.completed (or a session found by another road): the session is read back and judged there.
  checkout: (team, b) => once(team, b, bill => takeSession(team, bill, String(b.session))),
  // invoice.* and customer.subscription.*: Stripe is asked what the subscription is now.
  subscription: (team, b) => once(team, b, async bill => { if (!bill.subs[b.sub]) return { ignored: 'not-ours' }; await readSubs(team, bill, [b.sub]); return {}; }),
  // charge.refunded in full, and a dispute's events (never an inquiry's): a mark against the invoice that payment paid.
  undo: (team, b) => once(team, b, async bill => {
    const sub = String(b.sub), inv = String(b.invoice);
    if (!bill.subs[sub]) return { ignored: 'not-ours' };
    await readSubs(team, bill, [sub]);
    const u = bill.undone[inv] || { sub, until: Number(b.until) || bill.subs[sub].until || 0, refund: false, open: [], won: [], lost: [] };
    if (b.refund) u.refund = true;
    else {
      // A dispute only moves on: open, then lost, then won. One that has closed is not opened again by a late or
      // repeated event of its open days; one that was lost may still be won (Stripe's "late win": the money comes
      // back, and the payment counts again from that event); one that is won is never lost again.
      const d = String(b.dispute), won = u.won.includes(d), lost = u.lost.includes(d);
      if (b.how === 'open') { if (!won && !lost && !u.open.includes(d)) u.open.push(d); }
      else if (b.how === 'lost') { if (!won && !lost) { u.open = u.open.filter(x => x !== d); u.lost.push(d); } }
      else if (b.how === 'won' && !won) { u.open = u.open.filter(x => x !== d); u.lost = u.lost.filter(x => x !== d); u.won.push(d); }
    }
    bill.undone[inv] = u;
    return {};
  }),
};

/* ------------------------------------------------------ routes ------------------------------------------------------ */
const page = (status, title, words) => plainPage(status, title, `<h1>${title}</h1><p>${words}</p>`);
// GET /org/price: both prices, with the total for the request's country where the law asks for it up front (§12.6).
export async function price(request, env) {
  if (!shop(env).sells('base')) return no('not-ready');
  const country = /^[A-Z]{2}$/.test(String(request.cf && request.cf.country)) ? request.cf.country : '';
  const one = amount => ({ price: amount.toFixed(2), taxed: withTax(country, amount) });
  return reply({ currency: BILLING.currency, country, base: one(BILLING.basePrice), seat: one(BILLING.seatPrice) }, 200, { 'Cache-Control': 'private, max-age=300' }); // it differs by country: never kept by a cache between people
}
// POST /org/t/:t/buy. Never in the Play and iPhone apps (§12.9), whatever ORG_APPS says.
export async function buyTicket(request, env, ctx, info) {
  const b = await readJson(request);
  if (info.auth.kind === 'play' || info.auth.kind === 'ios') refuse('apps');
  const r = await info.hook('buyTicket', { kind: b.kind }, 'admin');
  return reply(r.body, r.status);
}
// GET /org/buy?p=<ticket> → 302 to the Payment Link. A person's browser comes here, so a refusal is a page.
export async function buy(request, env, ctx, info) {
  const s = shop(env);
  if (!s.sells('base') && !s.sells('seats')) return no('not-ready');
  const v = await readTicket(env, 'buy', info.url.searchParams.get('p') || '');
  const gone = () => page(404, 'This link does not work', 'Go back to Vdex, open Team and choose Buy again.');
  if (!v || typeof v.t !== 'string' || typeof v.id !== 'string' || (v.k !== 'base' && v.k !== 'seats') || !Number.isFinite(v.until)) return gone();
  if (!(now() < v.until)) return page(410, 'This link has run out', 'It worked for 10 minutes. Nothing was charged. Go back to Vdex, open Team and choose Buy again.');
  if (!s.sells(v.k)) return page(503, 'Not on sale just now', 'Nothing was charged. Try again later.');
  const r = await inTeam(env, v.t, 'hook', { x: { tid: v.t }, b: { id: v.id, kind: v.k }, p: { name: 'buyUse', auth: '' } });
  if (r.status !== 200) return gone();
  const to = new URL(s[v.k]);
  to.searchParams.set('client_reference_id', v.t + v.id);
  if (r.body.email) to.searchParams.set('prefilled_email', r.body.email);
  return new Response(null, { status: 302, headers: { Location: to.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
// GET /org/t/:t/billing → §12.5's state. `sell` says whether this device may be shown a price and a Buy: only an
// admin's, only where something is on sale, and never a Play or iPhone app, which is told no Stripe id either (§12.9).
export async function billingRoute(request, env, ctx, info) {
  const r = await info.hook('billing', {}, 'device');
  if (r.status !== 200) return reply(r.body, r.status);
  const store = info.auth.kind === 'play' || info.auth.kind === 'ios', out = { ...r.body.billing };
  if (store) { delete out.base; delete out.seatSubs; }
  return reply({ ...out, sell: !!r.body.admin && !store && shop(env).sells('base') });
}

// A team's answer to a call made for an event. A team that is not there (an id that never was one, or a team that
// has been deleted) is nothing to do; anything else that is not an answer goes back to Stripe as an error, so the
// event comes again. An event for a deleted team is logged: Stripe still holds a subscription for it, which only its
// buyer or the owner can cancel (nothing is written to Stripe from here).
const call = async (env, tid, name, b) => {
  const r = await inTeam(env, tid, 'hook', { x: { tid }, b, p: { name, auth: '' } });
  if (r.status === 200) return r.body;
  if (r.status === 410) console.error('org webhook team-ended ' + tid);
  return r.status === 403 || r.status === 404 || r.status === 410 ? { ignored: 'no-team' } : refuse(r.body && r.body.error === 'not-ready' ? 'not-ready' : 'server');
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
  }
  return null;
}
const SUB_EVENTS = ['invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed'];
const PAY_EVENTS = ['charge.refunded', 'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated', 'charge.dispute.closed'];
// What a dispute's own status says of the payment, whichever of its events carries it. An inquiry (Stripe's statuses
// that begin `warning_`: the bank is only asking, and no money has moved) is not among them and changes nothing. If
// it becomes a dispute, the same dispute comes again with `needs_response` (in charge.dispute.funds_withdrawn, when
// the money is taken back, and in charge.dispute.updated), and is taken then. A dispute that was lost and is won
// after all comes again as `won` (in charge.dispute.funds_reinstated, when the money comes back).
const DISPUTE = { __proto__: null, needs_response: 'open', under_review: 'open', lost: 'lost', won: 'won' };
// POST /org/stripe-webhook. Taken in whatever ORG says, so no payment, refund or cancellation is lost while the
// server is closed (§10.11). The signature is checked before any object is called. Answered 200 only once the team
// has stored the event; an event that is not about a team of ours is answered 200 and left alone.
export async function webhook(request, env) {
  const s = shop(env);
  if (!s.hook || !(await ready(env))) return no('not-ready');
  const ev = await stripeEvent(await readText(request, 1024 * 1024), request.headers.get('Stripe-Signature'), s.hook);
  if (!ev) return no('unauthorised');
  const o = ev.data && ev.data.object, type = String(ev.type || ''), id = ev.id;
  if (typeof id !== 'string' || !/^evt_[A-Za-z0-9_]{6,250}$/.test(id) || !o || typeof o !== 'object') { console.error('org webhook shape'); return reply({ ok: true, ignored: 'shape' }); } // a "thin" event: the endpoint must send snapshots
  let out = { ignored: 'type' };
  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    const ref = parseRef(o.client_reference_id);
    out = !ref || typeof o.id !== 'string' ? { ignored: 'not-ours' } : await call(env, ref.tid, 'checkout', { ev: id, session: o.id }); // the team it names reads the session back and judges it
  } else if (SUB_EVENTS.includes(type)) {
    const sub = type.startsWith('invoice.') ? subOfInvoice(o) : idOf(o);
    const tid = /^sub_[A-Za-z0-9]{6,250}$/.test(sub) ? await teamOfSub(env, sub) : null;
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
    const tid = /^sub_[A-Za-z0-9]{6,250}$/.test(sub) ? await teamOfSub(env, sub) : null;
    if (tid) out = await call(env, tid, 'undo', { ev: ev + ':' + invoice, invoice, sub, until: periodEnd(inv), ...what });
  }
  return out;
}
