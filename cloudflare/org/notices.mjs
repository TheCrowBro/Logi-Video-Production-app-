// Vdex for Organisations, the server: the emails about trials, payments and deadlines: their words and their days
// (docs/organisations-design.md §10.9, §12.2, §12.7, §12.8). Every one goes to the team's admin, at the address their
// own verified sign-in gave (team.mjs keeps it sealed), through the team's mail queue and mail.mjs's sender, inside
// the notices' share of the day's emails (meter.mjs).
//
// Like every organisation email they are plain: fixed words, one link to https://vdex.crowmade.app/, and nothing
// anyone typed. The server knows no team's name and no person's name, so none is in them. They carry nothing sealed:
// dates, and counts the server keeps anyway (members, invitations, seats). No price is in them either, so the words
// stay true whatever a seat costs, and the same email can be read on any phone.
//
//   kind            when                                                       how often
//   trial-ending    3 days before the trial's end                              once for an end
//   trial-ended     the day a trial ends unpaid (the team turns read-only)     once
//   unpaid-ending   3 days before a team that never paid is deleted            once
//   card-failing    Stripe's first failed payment (decision 22)                once each time payments start failing
//   readonly        the day a paid team turns read-only: its subscription      once
//                   ended, its payment was undone, or never came
//   last-week       each of the last 7 days before deletion (decision 3)       one a day, at most 7 in all
//   over-seats      day 0 and day 11 of the 14 days' notice (§12.8)            twice
//   wound-down      the service has closed (the owner's wind-down): the team    once (just before the team goes)
//                   has been deleted, and its subscriptions cancelled
//   service-notice  the owner's notice that the service will close after   once for a last day (admin.mjs notice-all)
//                   a last day, at least 60 days ahead (the terms' promise)
//   breach          the owner's notice that the server's security may have   once for a day found (admin.mjs notice-all)
//                   been breached: what the server could and could not read
//   subprocessor    the owner's notice that a company is added to those that    once for a day (admin.mjs notice-all)
//                   handle teams' information, or takes another's place
//   deleted         when the team is deleted for not being paid for; and       once (sent by alarms.mjs itself)
//                   when its admin deletes it and Stripe will not let the
//                   server cancel its subscription, to say what still runs
//
// A date in an email is a last day: what it warns of happens at 12:00 UTC on the day after, so nowhere on earth
// before that date is over (the times a team keeps are those moments; billing.mjs dayAfter). A warning that waits in
// the queue is looked at again when it is sent: its words are made from the team as it then is, and it is dropped if
// it is no longer true.
import { BILLING } from '../../js/org/proto.js';
import { DAY } from './secrets.mjs';
import { SITE } from './mail.mjs';
import { load, save, view, clock, untrue, dayAfter, PAYING } from './billing.mjs';

const APP = SITE + '/index.html', PRIVACY = SITE + '/org-privacy.html', SUBS = SITE + '/org-subprocessors.html';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dateOf = t => { const d = new Date(t); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const lastDayOf = t => dateOf(t - DAY);
const dayOf = s => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) ? Date.parse(s + 'T00:00:00Z') : null); // a notice-all's date // the date an email names for a deadline: the day before the moment it takes effect
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const PAY = `To carry on, open Vdex on a computer (${APP}), go to Team and choose Pay to carry on.`;
const KEEP = 'To keep a copy, open Vdex, go to Team and choose Download everything.';
const READ = 'Everyone in the team can still read everything and use Download everything; nothing can be changed.';
const LINK = 'Payments for Vdex teams are handled by Link, the payment service named on your receipt.';
const AT_LINK = `Your payment can still be completed at Link, where you paid. Do that instead of paying again. ${LINK} Sign in there with the email address you paid with.`;
const CHARGED = 'A subscription for this team is still being charged: to stop it, sign in at Link with the address you paid with and cancel it.';
// Why a paid team turned read-only: [what happened, what to do].
const STOPPED = {
  __proto__: null,
  sub: ['Your team\'s Vdex subscription has ended', PAY],
  undone: ['The payment for your team\'s Vdex subscription was undone (it was refunded, or the bank took it back)', `${PAY} If the payment is in dispute with your bank, it can still be completed at Link, where you paid: do that instead of paying again.`],
  late: ['The payment for your team\'s Vdex subscription could not be taken', AT_LINK],
};

// kind → (data) → [subject, paragraph, …]. `data` is only ever what alarms.mjs worked out: times and counts.
const WORDS = {
  'trial-ending': d => [`Your team's free trial on Vdex ends on ${lastDayOf(d.ends)}`,
    `Your team's ${BILLING.trialDays}-day free trial on Vdex ends on ${lastDayOf(d.ends)}.`,
    `To keep the team editable after that, open Vdex on a computer (${APP}), go to Team and choose Buy.`,
    `If you do nothing, the team becomes read-only after that day. ${READ} A team that stays unpaid is deleted from Vdex's server after ${lastDayOf(d.deleteOn)}.`],
  'trial-ended': d => ['Your team\'s free trial on Vdex has ended',
    `The free trial has ended, so your team on Vdex is read-only from today. ${READ}`,
    PAY,
    `If the team is not paid for, it will be deleted from Vdex's server after ${lastDayOf(d.deleteOn)}. We will email you on each of the last 7 days.`],
  'unpaid-ending': d => [`Your team on Vdex will be deleted after ${lastDayOf(d.deleteOn)}`,
    `Your team on Vdex was started without a free trial and has not been paid for, so it is read-only. It will be deleted from Vdex's server after ${lastDayOf(d.deleteOn)}.`,
    `To keep it, open Vdex on a computer (${APP}), go to Team and choose Buy on or before that day.`,
    KEEP],
  'card-failing': () => ['The payment for your team on Vdex did not go through',
    'The card for your team\'s Vdex subscription was declined. Stripe will try again over the next days, and the team stays fully usable meanwhile.',
    `To keep the team editable, update the card. ${LINK} Sign in there with the email address you paid with and change the payment method.`,
    'If the payment still cannot be taken, the team becomes read-only. Nothing is deleted then, and we will tell you first.'],
  readonly: d => { const [what, todo] = STOPPED[d.why] || STOPPED.sub; return ['Your team on Vdex is now read-only',
    `${what}, so the team is read-only from today. ${READ}`,
    todo,
    `If the team is not paid for, it will be deleted from Vdex's server after ${lastDayOf(d.deleteOn)}. We will email you on each of the last 7 days.`,
    ...(d.charged ? [CHARGED] : [])]; },
  'last-week': d => [`Your team on Vdex will be deleted after ${lastDayOf(d.deleteOn)}`,
    `Your team on Vdex is read-only and has not been paid for. It will be deleted from Vdex's server after ${lastDayOf(d.deleteOn)}: ${d.days === 0 ? 'that is today' : d.days === 1 ? 'that is tomorrow' : 'that is in ' + d.days + ' days'}. After that it cannot be brought back.`,
    d.why === 'late' ? AT_LINK : PAY,
    `${KEEP} The Team page also offers Archive now for old bookings.`,
    ...(d.charged ? [CHARGED] : [])],
  'over-seats': d => ['Your team on Vdex has more members than seats',
    `Your team has ${count(d.members, 'member', 'members')} and ${count(d.invitations, 'invitation', 'invitations')} for ${count(d.seats, 'seat', 'seats')}. New invitations cannot be made until there is room.`,
    `Remove someone or add seats by ${lastDayOf(d.readonlyOn)}${d.last ? ', ' + count(d.days, 'day', 'days') + ' from now' : ''}. Otherwise the team becomes read-only for its members after that day. You, the admin, can still edit, remove members and cancel invitations. Nobody is removed and nothing is deleted.`,
    `To add seats, open Vdex on a computer (${APP}), go to Team and choose Add seats.`],
  deleted: d => (d.byAdmin ? ['A subscription for the team you deleted on Vdex is still being charged',
    'You deleted your team on Vdex, and Stripe did not let us stop its subscription for you.',
    `${CHARGED} ${LINK}`]
    : ['Your team on Vdex has been deleted',
      'Your team on Vdex was not paid for, so it has now been deleted from Vdex\'s server, as our earlier emails said.',
      'Copies on your devices stay there, read-only, until you remove them: open Vdex and choose Remove from this device.',
      `You can start a new team with this address at any time (${APP}), without another free trial.`,
      ...(d.charged ? [CHARGED] : [])]),
  'service-notice': d => [`Vdex for Organisations will close after ${dateOf(d.last)}`,
    `We are closing Vdex for Organisations, the team space of Vdex. Your team works as it does now until the end of ${dateOf(d.last)}. After that day your team, and everything in it, will be deleted from Vdex's server, and its subscriptions cancelled. The unused part of any year paid for will be refunded to the card it was paid with.`,
    `${KEEP} Do it before that day.`,
    `Vdex itself, for your own work, carries on as before (${APP}).`],
  breach: d => ['A security incident on Vdex\'s team server may affect your team',
    `On ${dateOf(d.found)} we found that the security of Vdex's team server may have been breached, and that what it holds of your team may have been reached by someone who should not have.`,
    'What your team writes is sealed on your team\'s devices, with keys only those devices hold, so what the server holds of it cannot be read there: records, messages, files and the pages\' keys. What the server can read of a team (its members\' scrambled addresses, the admin\'s address, kept sealed, counts, dates and billing) is listed in section 3 of the organisation privacy notice: ' + PRIVACY,
    'To be safe, open Vdex, go to Team and check the members and devices listed there; remove any you do not know. Questions go to the address in section 1 of that notice.'],
  // (No word of the company itself: which it is, what it gets and why is on the page, which is changed first.)
  subprocessor: d => [`The companies that handle your team's information for Vdex will change on ${dateOf(d.from)}`,
    `From ${dateOf(d.from)} a company is added to those that handle teams' information for us (our sub-processors), or takes the place of one of them. The list, with what each company gets and why, is at ${SUBS}`,
    'Nothing is asked of you. If your organisation objects, reply to this email before that day. If we cannot resolve it, you can delete the team, and we refund the unused part of the year paid for.'],
  'wound-down': d => ['Vdex for Organisations has closed: your team has been deleted',
    'Vdex for Organisations has now closed, as we wrote to you before, so your team has been deleted from Vdex\'s server with everything in it.',
    d.charged ? CHARGED : 'Its subscriptions have been cancelled, so nothing more will be charged for it. The unused part of any year paid for will be refunded to the card it was paid with.',
    'Copies on your devices stay there, read-only, until you remove them: open Vdex and choose Remove from this device. Vdex itself, for your own work, carries on as before.'],
};
export const NOTICES = Object.keys(WORDS);
// A notice's email, or null for a kind that is not one of these (so the queue drops it).
export function noticeMail(kind, data = {}) {
  if (!Object.prototype.hasOwnProperty.call(WORDS, kind)) return null;
  const [subject, ...lines] = WORDS[kind](data || {});
  const link = text => [APP, PRIVACY, SUBS].reduce((h, u) => h.split(u).join(`<a href="${u}">${u}</a>`), esc(text));
  return { subject, text: lines.join('\n\n') + '\n', html: lines.map(l => `<p>${link(l)}</p>`).join('') };
}
// What a warning says of the team as it is now. `queued`: what was worked out when it was queued (only which of the
// two over-seats warnings it is, is taken from it). null: there is nothing true to say any more.
function words(team, kind, queued, bill, v, t) {
  if (untrue(kind, v)) return null;
  // Whatever of the team's is still being paid for at Stripe: the server stops none of it while the team is there.
  const charged = (kind === 'readonly' || kind === 'last-week') && Object.values(bill.subs).some(s => PAYING.includes(s.status) && !s.cancelAtEnd);
  if (kind === 'trial-ending') return { ends: v.trialEnds, deleteOn: dayAfter(v.trialEnds + BILLING.readonlyDays * DAY) };
  if (kind === 'trial-ended' || kind === 'unpaid-ending') return { deleteOn: v.deleteOn };
  if (kind === 'readonly') return { deleteOn: v.deleteOn, why: bill.stop, charged };
  if (kind === 'last-week') { const slot = Math.floor((t - (v.deleteOn - BILLING.lastWeekDays * DAY)) / DAY); return slot < 0 || slot >= BILLING.lastWeekDays ? null : { slot, deleteOn: v.deleteOn, days: BILLING.lastWeekDays - 1 - slot, why: bill.stop, charged }; }
  if (kind === 'wound-down') return { charged: !!(queued && queued.charged) };
  if (kind === 'service-notice') { const day = dayOf(queued && queued.date); return day === null || t >= day + DAY ? null : { last: day }; } // (past the last day it is no longer news)
  if (kind === 'breach') { const day = dayOf(queued && queued.date); return day === null ? null : { found: day }; }
  if (kind === 'subprocessor') { const day = dayOf(queued && queued.date); return day === null || t >= day ? null : { from: day }; }
  if (kind === 'over-seats') {
    if (t >= v.over.readonlyOn) return null;
    const last = !!(queued && queued.last);
    return { members: v.members, invitations: v.invitations, seats: v.seats, readonlyOn: v.over.readonlyOn, ...(last ? { last, days: Math.max(1, Math.ceil((v.over.readonlyOn - DAY - t) / DAY)) } : {}) };
  }
  return {};
}
// Is a queued notice no longer true, so that it would not be sent? (The alarm asks, to take it out of the queue first.)
export const stale = (team, kind, queued) => !words(team, kind, queued, load(team), view(team, { admin: true }), clock(team));
// S1's queue asks for a queued notice's words through this (hooks.mail), at the moment it is about to send it. A
// last-week warning says how long is left on the day it goes, which is the day after it was queued when that day had
// no email left for it: it then is that day's warning, so there is never a second one the same day.
export function mail(team, kind, queued) {
  const v = view(team, { admin: true }), t = clock(team), bill = load(team), d = words(team, kind, queued, bill, v, t);
  if (!d) return null;
  if (kind === 'last-week' && !(bill.lw && bill.lw.on === v.deleteOn && bill.lw.n > d.slot)) { bill.lw = { on: v.deleteOn, n: d.slot + 1 }; save(team, bill); }
  return noticeMail(kind, d);
}

// The notices a team is due now, from its record and the state a device would be shown. Each has a mark (`key`,
// `value`): once told, it is not told again for the same day, end or deadline. Nothing here sends anything: what is
// queued is only which notice (and which of the two over-seats ones); its words are made when it is sent.
export function noticesDue(bill, v, t) {
  const out = [], told = bill.told || {};
  const add = (kind, key, value, data = {}) => { if (told[key] !== value) out.push({ kind, key, value, data }); };
  if (v.state === 'trial' && t >= v.trialEnds - 3 * DAY) add('trial-ending', 'trialEnding', v.trialEnds);
  if (v.state === 'late') add('card-failing', 'late', v.lateSince);
  if (v.state === 'unpaid' && t >= v.deleteOn - BILLING.unpaidWarnDays * DAY) add('unpaid-ending', 'unpaidEnding', v.deleteOn);
  if (v.state === 'readonly') {
    add(bill.stop === 'trial' ? 'trial-ended' : 'readonly', 'stopped', v.readonlySince);
    // The last week: one email for each of the 7 days before deletion, the first a week before to the hour.
    const from = v.deleteOn - BILLING.lastWeekDays * DAY, n = bill.lw && bill.lw.on === v.deleteOn ? bill.lw.n : 0;
    if (t >= from && t < v.deleteOn) { const slot = Math.floor((t - from) / DAY); if (n <= slot) out.push({ kind: 'last-week', lw: { on: v.deleteOn, n: slot + 1 }, data: {} }); }
  }
  if (v.over && t < v.over.readonlyOn) {
    if (t < v.over.since + 11 * DAY) add('over-seats', 'over0', v.over.since); // (one that waited for an address until the reminder is due gives way to it: the same words twice in one day say nothing more)
    else add('over-seats', 'over11', v.over.since, { last: true });
  }
  return out;
}
// When the next notice falls due (or a state changes by the clock alone), after t.
export function nextNotice(bill, v, t) {
  const at = [];
  if (v.state === 'trial') at.push(v.trialEnds - 3 * DAY, v.trialEnds);
  if (v.state === 'unpaid') at.push(v.deleteOn - BILLING.unpaidWarnDays * DAY, v.deleteOn);
  if (v.state === 'readonly') { for (let k = 0; k < BILLING.lastWeekDays; k++) at.push(v.deleteOn - (BILLING.lastWeekDays - k) * DAY); at.push(v.deleteOn); }
  if (v.over) at.push(v.over.since + 11 * DAY, v.over.readonlyOn);
  if (v.lateEnds) at.push(v.lateEnds); // the day a payment that has not come stops counting
  const later = at.filter(x => x > t);
  return later.length ? Math.min(...later) : null;
}
