// Vdex for Organisations: the billing screens of the Team page (docs/organisations-design.md §12, §15.4, §22.5:
// track U2). The banners (one at a time, the most serious first), the subscription as the admin sees it, Buy and Add
// seats, deleting the team, and the room the team has used. Every price, Buy and seats control is drawn through one
// question, window.vdexTeam.sell(), which is false in the Google Play and iPhone apps, whatever the state: there the
// one sentence of §12.9 stands in their place. Reached only by import(), from js/pages/team.js.
import { h, toast, announce } from '../util.js';
import * as api from './api.js';
import { BILLING, TIMES, ENTERPRISE } from './proto.js';
import { STORE, ENT_STOPS, dateOf, lastDay, plural, say, flow, act, said, pinOk, refusedOut } from './members.js';
import { css, storeApp, app } from './where.js';
import { SITE } from '../version.js';

const DAY = TIMES.day;
const name = team => (team && team.name) || 'Your team';
const V = () => window.vdexTeam;
// sell() is the one gate (§12.9): never true in a store app; elsewhere only while the server says so.
export const sells = () => { try { return !!(V() && V().sell()); } catch { return false; } };
const support = () => h('a', { href: 'mailto:support@crowmade.app' }, 'support@crowmade.app');

/* ------------------------------------------------ what the admin's screens hold ------------------------------------------------ */
// The billing the device was last given (team.billing: the sync answer, `hello`, `bill`), or the admin's own look at
// GET billing where that is newer. The look finds a payment whose event has not come yet (§12.3).
const looked = new WeakMap();   // team → { at, bill }
const heard = new WeakMap();    // team → when its 'billing' event last came
export function bill(team) {
  const l = looked.get(team), b = team.billing;
  if (l && (!b || l.at >= (heard.get(team) || 0))) return l.bill;
  return b || null;
}
export async function look(team) {
  if (!team.can('admin')) return bill(team);
  const r = await team._.req('billing');
  looked.set(team, { at: Date.now(), bill: r });
  return r;
}
// The price, for the request's country (GET /org/price), asked once while Buy may be drawn.
let price = null;
async function priceOf() {
  if (price) return price;
  try { price = await api.request('price'); } catch { price = null; }
  return price;
}
const money = (p, per) => {
  if (!p) return '';
  const n = Number(p.taxed ? p.taxed.total : p.price), amount = n.toLocaleString('en-US', p.taxed ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 });
  return p.taxed ? `${amount} ${price.currency} ${per} in ${p.taxed.place}, including ${p.taxed.rate}% ${p.taxed.tax}` : `${amount} ${price.currency} ${per} plus any tax where you live`;
};
const fallback = (n, per) => `${n.toLocaleString('en-US')} ${BILLING.currency} ${per} plus any tax where you live`;
// Enterprise's price in words (B6): the list price, always a month (the country's total is on the payment page).
export const entWhere = team => 'It comes with Enterprise' + (sells() && (team.billing || {}).sellEnt ? ': see Team settings, Subscription.' : '.');   // (company sign-in's card and the staff list's)
const entPrice = () => `${ENTERPRISE.price.toLocaleString('en-US')} ${BILLING.currency} a ${ENTERPRISE.every}`;

/* ------------------------------------------------ the read-only line ------------------------------------------------ */
// Why this device's edits cannot go to the team now, in words, for the screens where a member would otherwise type
// (the shell, and U3's pages, ask the Team page's line()). '' while the team takes changes. A device that is out of
// its team (removed, deleted, the history alert) is the shell's to say (outNote()).
// More members than seats for 14 days: the primary admin alone still writes (cloudflare/org/billing.mjs mayWrite). Any other
// admin can only make room: remove people, cancel invitations, add seats, or stop being an admin.
const chief = team => team.can('admin') && (!team.primary || team.primary() === team.me.mid);
export function why(team) {
  if (!team || (team._ && team._.gone)) return '';
  const b = team.billing, closed = (team._ && team._.closed) || '';
  if (b && (b.state === 'readonly' || b.state === 'unpaid' || b.state === 'ended')) return 'read-only';
  if (b && !chief(team) && b.over && Number(b.over.readonlyOn) <= Date.now()) return 'over-seats';
  return closed === 'read-only' || closed === 'over-seats' ? closed : '';
}
const overLine = (team, n) => (team.can('admin') ? `${n} has more members than seats, so only the primary admin can change anything until they fit the seats again.` : `${n} has more members than seats, so it is read-only for members until your admin sorts it out.`);
export function closedLine(team) {
  const w = why(team); if (!w) return '';
  const admin = team.can('admin'), n = name(team), waits = team.pending().n;
  const head = w === 'over-seats' ? overLine(team, n)
    : admin ? `${n} is read-only: nothing can be changed, and everything can still be read.` : `${n} is read-only. Ask your admin.`;
  return head + (waits ? ` ${plural(waits, 'change')} made on this device ${waits === 1 ? 'waits' : 'wait'}, and cannot be sent while it is read-only.` : '');
}

/* ------------------------------------------------ the banners ------------------------------------------------ */
// One at a time, the most serious first (§15.4): the team deleted from the server, its last week, read-only, more
// members than seats (members, once read-only), the card failing (the admin), more members than seats (the admin), and
// teams paused. The device being out of its team (the history alert among them) is drawn above them by the page.
// The last week runs up to the deletion: once the day has passed, the team is deleted (the server sends no view of a
// deleted team, so the device keeps the last one it held), and nothing may say it "will be", or offer to pay.
const lastWeek = b => (b.state === 'readonly' || b.state === 'unpaid') && !!b.deleteOn && Number(b.deleteOn) - Date.now() <= 7 * DAY;
export const deletedNow = team => { const b = team && team.billing; return !!b && (b.state === 'ended' || ((b.state === 'readonly' || b.state === 'unpaid') && !!b.deleteOn && Number(b.deleteOn) <= Date.now())); };
const goneOf = team => (team && team._ && team._.gone) || '';
export function bannerKind(team) {
  const b = team.billing, admin = team.can('admin'), gone = goneOf(team);
  if (gone === 'removed' || gone === 'ended') return '';   // the out-of-team note above says it, with Remove from this device
  if (deletedNow(team)) return 'deleted';
  if (b && lastWeek(b)) return 'last-week';
  if (b && (b.state === 'readonly' || b.state === 'unpaid')) return 'read-only';
  if (b && !chief(team) && b.over && Number(b.over.readonlyOn) <= Date.now()) return 'over-seats';
  if (why(team) === 'read-only') return 'read-only';
  if (why(team) === 'over-seats' && !chief(team)) return 'over-seats';
  if (b && admin && b.state === 'late') return 'late';
  if (b && admin && b.over) return 'seats';
  if ((V() && V().paused)) return 'paused';
  return '';
}
const payBtn = (team, label = 'Pay to carry on') => (sells() ? h('button', { class: 'btn primary', type: 'button', onclick: () => buy(team, 'base') }, label) : null);
const storeLine = () => (storeApp() ? h('p', { class: 'org-store' }, STORE) : null);
export function banner(team) {
  const kind = bannerKind(team); if (!kind) return null;
  const b = team.billing || {}, admin = team.can('admin'), n = name(team), v = V();
  const box = (cls, ...kids) => h('div', { class: 'card org-banner ' + cls, role: kind === 'paused' ? 'status' : 'alert', 'data-banner': kind }, kids);
  const waits = team.pending().n, waiting = waits ? h('p', null, `${plural(waits, 'change')} made on this device ${waits === 1 ? 'waits' : 'wait'}, and cannot be sent while the team is read-only.`) : null;
  switch (kind) {
    case 'deleted': return box('danger', h('p', null, h('strong', null, `${n} has been deleted from Vdex’s server.`)), h('p', null, 'This device keeps its copy, read-only, until you remove it. Download everything still saves what is on this device.'),
      goneOf(team) ? null : h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: () => import('./shell.js').then(m => m.removeAsk()) }, 'Remove from this device')));   // (under the alert, its note has the button)
    case 'last-week': {
      const offers = admin && v ? h('div', { class: 'org-offers' }) : null; if (offers) v.offers(offers);
      return box('danger', h('p', null, h('strong', null, `${n} will be deleted from Vdex’s server after ${lastDay(b.deleteOn)}. Download everything now.`)),
        admin ? h('p', null, storeApp() ? 'After that day it cannot be brought back.' : 'After that day it cannot be brought back, unless it is paid for before then.') : h('p', null, 'Ask your admin.'),
        admin ? storeLine() : null, waiting,
        h('div', { class: 'actions' }, admin ? payBtn(team, 'Pay') : null, v ? v.everythingButton() : null), offers);
    }
    case 'read-only': return box('warn', h('p', null, h('strong', null, admin ? `${n} is read-only.` : `${n} is read-only. Ask your admin.`)),
      admin ? h('p', null, `Nothing can be changed, and everything can still be read. ${b.deleteOn ? `It will be deleted from Vdex’s server after ${lastDay(b.deleteOn)}${storeApp() ? '.' : ', unless it is paid for before then.'}` : ''}`) : h('p', null, 'Nothing can be changed, and everything can still be read. Download everything works.'),
      admin ? storeLine() : null, waiting,
      h('div', { class: 'actions' }, admin ? payBtn(team) : null, v ? v.everythingButton() : null));
    case 'over-seats': return box('warn', h('p', null, h('strong', null, overLine(team, n))),
      admin ? h('p', null, `You can still ${sells() ? 'add seats, ' : ''}remove members, cancel invitations and stop being an admin.`) : null, admin ? storeLine() : null, waiting,
      admin && sells() ? h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => buy(team, 'seats') }, 'Add seats')) : null);
    case 'late': return box('warn', h('p', null, h('strong', null, storeApp() ? `The last payment for ${n} did not go through.` : `The card for ${n} was declined. Stripe will try again. Update the card to keep the team editable.`)),
      storeApp() ? [b.lateEnds ? h('p', null, editable(b)) : null, storeLine()] : h('p', null, `Update it at Link, where you paid.${b.lateEnds ? ' ' + editable(b) : ''}`));
    case 'seats': {
      const after = Number(b.over.readonlyOn) <= Date.now(), fix = storeApp() ? 'Remove someone' : 'Remove someone or add seats', others = team.admins && team.admins().length > 1, who = others ? 'members, and every admin but the primary,' : 'members';
      return box('warn', h('p', null, h('strong', null, `${plural(b.members, 'member')} and ${plural(b.invitations, 'invitation')} for ${plural(b.seats, 'seat')}.`)),
        h('p', null, after ? `${others ? 'Members, and every admin but you,' : 'Members'} are read-only until they fit the seats again. ${fix}: you can still edit, remove members and cancel invitations.` : `${fix} by ${lastDay(b.over.readonlyOn)}, or ${who} become read-only on the day after.`),
        storeApp() ? storeLine() : null,
        sells() ? h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => buy(team, 'seats') }, 'Add seats')) : null);
    }
    case 'paused': return box('', h('p', null, 'Teams are paused for maintenance. Your work on this device is safe and will be sent when they are back.'));
    default: return null;
  }
}
// The last week (§12.7): a sheet each time the team space is opened, with Download everything; the admin's also with
// Pay and Archive now. Here: once each time the Team page is opened in a visit.
const told = new WeakSet();
export function lastWeekSheet(team) {
  const b = team.billing; if (!b || !lastWeek(b) || goneOf(team) || deletedNow(team) || told.has(team)) return null;
  told.add(team);
  const admin = team.can('admin'), v = V(), n = name(team);
  const F = flow(`${n} will be deleted`);
  const offers = admin && v ? h('div', { class: 'org-offers' }) : null; if (offers) v.offers(offers);
  F.step(`${n} will be deleted`,
    h('p', null, `${n} will be deleted from Vdex’s server after ${lastDay(b.deleteOn)}. Download everything now: after that day it cannot be brought back.`),
    admin ? (storeApp() ? storeLine() : h('p', null, 'Paying before then keeps it, with everything in it.')) : h('p', null, 'Ask your admin.'),
    h('div', { class: 'actions' }, admin ? payBtn(team, 'Pay') : null, v ? v.everythingButton() : null), offers,
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close')));
  return F;
}

/* ------------------------------------------------ the subscription (the admin's) ------------------------------------------------ */
// The days a trial has left, counted to the last day the emails name (its end is at 12:00 UTC on the day after):
// today counts, so on that day it is the last; in the half day after it, it ends at noon.
function trialLine(b) {
  const lastDate = Math.floor((Number(b.trialEnds) - DAY) / DAY), today = Math.floor(Date.now() / DAY), left = lastDate - today + 1;
  if (left <= 0) return 'Free trial: it ends today at 12:00 UTC.';
  return `Free trial: ${left === 1 ? 'its last day is today' : plural(left, 'day') + ' left'}. It ends after ${lastDay(b.trialEnds)}.`;
}
// Late: the moment the team turns read-only is exact (§12.5), so the day named is the last whole day before it.
const editable = b => (b.lateEnds ? `The team stays editable through ${lastDay(b.lateEnds)}.` : '');
export function stateLine(team, b = bill(team)) {
  const n = name(team);
  if (deletedNow({ billing: b })) return `${n} has been deleted from Vdex’s server.`;
  if (!b) return 'Vdex has not heard about the subscription from its server yet. It will when this device next syncs.';
  const store = storeApp();
  switch (b.state) {
    case 'trial': return trialLine(b);
    case 'paid': return `Paid until ${dateOf(b.paidUntil)}.${b.base && b.base.cancelAtEnd ? ' It will not renew: it ends then.' : ''}`;
    case 'late': return [Number(b.paidUntil) > 0 ? `Paid until ${dateOf(b.paidUntil)}. The last payment did not go through${store ? '.' : ', and Stripe will try again.'}` : `The first payment has not gone through yet${store ? '.' : ', and Stripe will try again.'}`, editable(b)].filter(Boolean).join(' ');
    case 'readonly': return `Read-only since ${dateOf(b.readonlySince)}. ${n} will be deleted from Vdex’s server after ${lastDay(b.deleteOn)}${store ? '.' : ', unless it is paid for before then.'}`;
    case 'unpaid': return `Not paid for yet, so ${n} is read-only. It will be deleted from Vdex’s server after ${lastDay(b.deleteOn)}${store ? '.' : ', unless it is paid for before then.'}`;
    case 'ended': return `${n} has been deleted from Vdex’s server.`;
    default: return 'Vdex cannot tell the state of the subscription just now.';
  }
}
export function subscriptionCard(team, redraw) {
  const b = bill(team), sell = sells(), el = h('div', { class: 'org-subscription stack' });
  const kids = [h('p', { class: 'org-state' }, stateLine(team, b))];
  if (b) kids.push(h('p', null, `${plural(b.members, 'member')} and ${plural(b.invitations, 'invitation')} waiting, for ${plural(b.seats, 'seat')}.${b.over ? ' That is more than the seats.' : ''}`));
  if (b && Array.isArray(b.seatSubs) && b.seatSubs.length && !storeApp()) kids.push(h('ul', { class: 'org-list' }, b.seatSubs.map(s => h('li', null, `${plural(s.qty, 'extra seat')}, paid until ${dateOf(s.until)}`))));
  // Enterprise (B6): a monthly subscription of its own on top of the plan, shown while the team is on it.
  // …and the 30 days' grace once it has ended (A4), and then that it has ended.
  if (b && !b.ent && Number(b.entGrace) > 0) kids.push(h('p', { class: 'org-ent', 'data-ent': 'grace' }, `Enterprise has ended. What it adds carries on until ${dateOf(b.entGrace)}. ${ENT_STOPS}${team.admins && team.admins().length > 1 ? ' Any admins after the first are then asked to step down.' : ''}`));
  else if (b && !b.ent && Number(b.entEnded) > 0) kids.push(h('p', { class: 'org-ent', 'data-ent': 'ended' }, `Enterprise ended on ${dateOf(b.entEnded)}.`));
  if (b && b.ent) kids.push(h('p', { class: 'org-ent' }, storeApp() ? 'This team is on Enterprise.' : `Enterprise: ${entPrice()}${b.entSub ? `, paid until ${dateOf(b.entSub.until)}${b.entSub.cancelAtEnd ? '. It will not renew: it ends then.' : '.'}` : '.'}`));
  if (sell && deletedNow({ billing: b })) kids.push(h('p', { class: 'muted small' }, 'There is nothing left to pay for: the team is no longer on Vdex’s server.'));
  else if (sell) {
    const priced = h('p', { class: 'org-price muted small' }, `Vdex for Organisations: ${fallback(BILLING.basePrice, 'a year')}, for the admin and ${BILLING.baseSeats} seats. Each extra seat: ${fallback(BILLING.seatPrice, 'a year')}.`);
    priceOf().then(p => { if (p && p.base) priced.textContent = `Vdex for Organisations: ${money(p.base, 'a year')}, for the admin and ${BILLING.baseSeats} seats. Each extra seat: ${money(p.seat, 'a year')}.`; });
    kids.push(priced);
    const paying = b && (b.state === 'paid' || b.state === 'late'), entSale = !!(paying && b.sellEnt && !b.ent);
    if (entSale) kids.push(h('p', { class: 'org-ent-price muted small' }, `Enterprise: ${entPrice()}, on top of the plan, renewing each month until it is cancelled. Company sign-in, your staff list from Okta or Microsoft Entra, Frame.io links on bookings, and up to ${ENTERPRISE.admins} admins (each admin after the first takes a seat).`));
    else if (b && !paying && !b.ent && b.sellEnt) kids.push(h('p', { class: 'org-ent-price muted small' }, `Enterprise, ${entPrice()} on top of the plan, can be added once the team is paid for.`));
    kids.push(h('div', { class: 'actions' },
      !paying ? h('button', { class: 'btn primary', type: 'button', onclick: () => buy(team, 'base') }, b && (b.state === 'readonly' || b.state === 'unpaid') ? 'Pay to carry on' : 'Buy') : null,
      paying ? h('button', { class: 'btn primary', type: 'button', onclick: () => buy(team, 'seats') }, 'Add seats') : null,
      entSale ? h('button', { class: 'btn ghost', type: 'button', 'data-buy': ENTERPRISE.kind, onclick: () => buy(team, ENTERPRISE.kind) }, 'Add Enterprise') : null),
      paying ? h('p', { class: 'muted small' }, 'Each purchase of seats is a yearly subscription of its own. To have fewer, cancel one at Link, where you paid: its seats go at the end of its year.') : null);
  } else if (storeApp()) kids.push(h('p', { class: 'org-store' }, STORE));
  else kids.push(h('p', { class: 'muted small' }, 'Buying is not open just now. Vdex shows Buy here as soon as it is.'));
  el.append(...kids.filter(Boolean));
  // The admin's own look at the server's billing (it holds what only the admin is shown: the purchases of seats, the
  // card's last day), at most once a minute while the card is drawn, and again whenever the team's billing has changed.
  const l = looked.get(team);
  if (team.can('admin') && (!l || Date.now() - l.at > 60e3 || (heard.get(team) || 0) > l.at)) look(team).then(() => { if (el.isConnected) redraw(); }, () => {});
  return el;
}

/* ------------------------------------------------ buying ------------------------------------------------ */
// Buy and Add seats (§12.3): a ticket for /org/buy, opened by the admin's own tap as a page of its own (it works for
// 10 minutes). When the admin comes back, the server is asked again: it finds the payment even before Stripe's event.
export async function buy(team, kind) {
  if (!sells()) return null;   // (never drawn where it may not be: this is the net)
  await css('people');
  const what = kind === 'seats' ? 'Add seats' : kind === ENTERPRISE.kind ? 'Add Enterprise' : 'Buy';
  const F = flow(what);
  const get = async () => {
    F.step(what, h('p', { role: 'status' }, 'Getting the payment page ready…'));
    let r;
    try { r = await team._.req('buyTicket', { body: { kind } }); } catch (e) { F.step(what, h('p', { class: 'org-say', role: 'alert' }, say(e, { team, admin: true })), h('div', { class: 'actions' }, act(F, 'Try again', get, 'btn primary'), close())); return; }
    // In the desktop app the page is served from the app's own local address, which passes /org/ on but never a
    // redirect: the payment page is the site's own address there, which the app opens in the web browser (§9.8).
    const url = new URL(r.url, app() === 'desktop' ? SITE : location.href).href;
    F.step('Pay at Stripe',
      h('p', null, kind === 'seats' ? 'The payment page opens in a new tab. Choose how many seats to add there.' : 'The payment page opens in a new tab.'),
      h('p', { class: 'muted small' }, 'The link works for 10 minutes. When you have paid, come back to Vdex: it checks the payment.'),
      h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener', onclick: () => { watchPayment(team); setTimeout(() => F.close(), 0); } }, 'Go to the payment page'), close()));
  };
  const close = () => h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Close');
  await get();
  return F;
}
const before = new WeakMap();
const sum = b => (b ? `${b.state}|${b.paidUntil || 0}|${b.seats}` : '');
// Thanks, when the team is paid (or has more seats) than before the admin went to pay.
export function thank(team, was, now) {
  if (!now || !was || sum(was) === sum(now)) return false;
  const paid = (now.state === 'paid') && (was.state !== 'paid' || Number(now.paidUntil) > Number(was.paidUntil || 0));
  const seats = Number(now.seats) > Number(was.seats);
  if (!paid && !seats) return false;
  const words = paid ? `Thank you. ${name(team)} is paid until ${dateOf(now.paidUntil)}.` : `Thank you. ${name(team)} has ${plural(now.seats, 'seat')} now.`;
  toast(words); announce(words);
  return true;
}
function watchPayment(team) {
  before.set(team, bill(team));
  let last = 0;
  const back = async () => {
    if (document.visibilityState !== 'visible' || Date.now() - last < 3000) return;
    last = Date.now();
    try { const now = await look(team); if (thank(team, before.get(team), now)) { before.delete(team); stop(); } redrawSoon(); } catch { /* asked again at the next return */ }
  };
  const stop = () => { document.removeEventListener('visibilitychange', back); removeEventListener('focus', back); clearTimeout(timer); };
  document.addEventListener('visibilitychange', back); addEventListener('focus', back);
  const timer = setTimeout(stop, 48 * 3600e3);
  return stop;
}
let redrawSoon = () => {};
// The page says how it is drawn again; and a `bill` frame or a sync that brings the payment says thanks too.
export function follow(team, redraw) {
  redrawSoon = redraw;
  return team.on('billing', () => {
    heard.set(team, Date.now());
    const pending = before.get(team);
    if (pending && thank(team, pending, team.billing)) before.delete(team);
    redraw();
    lastWeekSheet(team);   // the last week may begin while the page is open
  });
}

/* ------------------------------------------------ deleting the team ------------------------------------------------ */
// Delete this team (§11.7, §12.3): the team's name typed, a fresh code (purpose `forget`), and the PIN. The server
// cancels the team's subscriptions at Stripe first; nothing is refunded by itself.
export function deleteSheet(team) {
  if (refusedOut(team)) return null;
  css('people');
  const n = name(team), me = team.member(team.me.mid) || {}, v = V();
  const F = flow(`Delete ${n}?`, { keeps: true });
  const typed = h('input', { id: 'org-end-name', type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 200 });
  const email = h('input', { id: 'org-end-email', type: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: false, maxLength: 254, value: me.email || '' });
  const ask = act(F, 'Email me a code', async () => {
    if (refusedOut(team)) return;
    if (typed.value.trim() !== String(team.name || '').trim()) { typed.focus(); throw said(`Type the team’s name exactly as it is: ${n}.`); }
    const address = email.value.trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { email.focus(); throw said('Type the address you use for the team.'); }
    let r;
    try { r = await api.signIn.start(address, 'forget'); } catch (e) {
      if (e && (e.code === 'busy-day' || e.code === 'mail-cap')) throw said('You have had all the codes Vdex can send you today. A code can take a few minutes: check your spam folder. You can ask again tomorrow.');
      throw e;
    }
    code(address, r && r.left === 0);
  }, 'btn primary', { team, admin: true });
  const code = (address, last) => {
    const box = h('input', { id: 'org-end-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 8, spellcheck: false });
    const go = act(F, `Delete ${n}`, async () => {
      if (!/^\d{6}$/.test(box.value.trim())) { box.focus(); throw said('Type the 6-digit code from the email.'); }
      if (refusedOut(team) || !(await pinOk(`delete ${n}`))) return;
      try { await team.admin.end(box.value.trim()); } catch (e) {
        const done = e && e.body && Array.isArray(e.body.cancelled) ? e.body.cancelled.length : 0;
        if (e && e.code === 'server' && done) throw said(`Vdex cancelled ${done === 1 ? '1 of the team’s subscriptions' : `${done} of the team’s subscriptions`} at Stripe, then could not reach Stripe for the rest, so ${n} has not been deleted. Try again in a few minutes.`);
        if (e && e.code === 'server') throw said('Vdex could not reach Stripe to cancel the subscriptions, so nothing has ended. Try again in a few minutes.');
        if (e && e.code === 'busy' && e.body && e.body.why === 'ending') throw said(`${n} is being deleted just now. Wait a minute, then look again.`);
        throw e;
      }
      F.close(); toast(`${n} was deleted.`); announce(`${n} was deleted.`);
    }, 'btn danger', { team, admin: true });
    box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    F.step('Check your email',
      h('p', null, `Vdex emailed a 6-digit code to ${address}. Type it here to delete ${n}.`),
      last ? h('p', { class: 'muted small' }, 'That was the last code for today. A code can take a few minutes: check your spam folder. You can ask again tomorrow.') : null,
      h('div', { class: 'field wide' }, h('label', { for: 'org-end-code' }, 'The 6-digit code'), box),
      h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Keep the team')));
  };
  F.step(`Delete ${n}?`,
    h('p', null, `Everything of ${n} is deleted from Vdex’s server, for everyone in it: bookings, chats, files and members. Each device keeps its own copy, read-only, until its owner removes it.`),
    storeApp() ? h('p', null, 'Its subscriptions are cancelled at once, and nothing is refunded automatically. If one cannot be cancelled, Vdex emails you what to do.')
      : h('p', null, 'Its subscriptions are cancelled at Stripe first, at once. Nothing is refunded automatically: if you think you are owed a refund, write to ', support(), '. If Stripe refuses to cancel one, Vdex emails you how to stop it at Link, where you paid.'),
    h('p', { class: 'warn' }, 'This address cannot have another free trial.'),
    h('p', null, 'Download everything first: once the team is deleted, nothing can bring it back.'),
    v ? h('div', { class: 'actions' }, v.everythingButton()) : null,
    h('div', { class: 'field wide' }, h('label', { for: 'org-end-name' }, `Type the team’s name: ${n}`), typed),
    h('div', { class: 'field wide' }, h('label', { for: 'org-end-email' }, 'Your address, for a code'), email),
    h('div', { class: 'actions' }, ask, h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, 'Keep the team')));
  return F;
}

/* ------------------------------------------------ usage ------------------------------------------------ */
const size = n => { n = Number(n) || 0; return n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' bytes'; };
export function usageCard(team) {
  const u = team.usage();
  const meter = (id, label, used, of) => {
    const words = `${label}: ${size(used)} of ${size(of)} used`;
    return h('div', { class: 'org-meter' }, h('p', { id }, words), h('meter', { min: 0, max: Math.max(1, Number(of) || 1), value: Math.min(Number(used) || 0, Number(of) || 0), low: 0.8 * (Number(of) || 1), high: 0.95 * (Number(of) || 1), optimum: 0, 'aria-labelledby': id }));
  };
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-usage-h' }, h('h2', { id: 'org-usage-h' }, 'Usage'),
    meter('org-usage-text', 'Text', u.text, u.quota.text), meter('org-usage-files', 'Files', u.files, u.quota.files),
    team.can('admin') ? fullLine('text', u.text, u.quota.text) : null, team.can('admin') ? fullLine('files', u.files, u.quota.files) : null);
}
// At 80% of a quota the admin is told, with what to do (§16.1); at 100% what is refused.
function fullLine(kind, used, of) {
  const share = Number(of) > 0 ? Number(used) / Number(of) : 0; if (share < 0.8) return null;
  const fix = kind === 'files' ? (sells() ? 'Archive old bookings, delete files in chats, or add seats.' : 'Archive old bookings, or delete files in chats.') : 'Archive old bookings, or delete what is no longer needed.';
  const what = kind === 'files' ? 'files' : 'text';
  return h('p', { class: 'warn', role: 'status' }, share >= 1 ? `The team’s room for ${what} is full: new ${kind === 'files' ? 'files are' : 'changes are'} refused until there is room. ${fix}` : `The team has used ${Math.floor(share * 100)}% of its room for ${what}. ${fix}`);
}
export { priceOf, money }; // (for js/org/storage.js: idea 24)
