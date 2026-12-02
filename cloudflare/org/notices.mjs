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
//   readonly        the day a subscription ends and the team turns read-only   once
//   last-week       each of the last 7 days before deletion (decision 3)       one a day, at most 7 in all
//   over-seats      day 0 and day 11 of the 14 days' notice (§12.8)            twice
//   deleted         when the team has been deleted                             once (sent by alarms.mjs itself)
import { BILLING } from '../../js/org/proto.js';
import { DAY } from './secrets.mjs';
import { SITE } from './mail.mjs';
import { load, save, view, clock } from './billing.mjs';

const APP = SITE + '/index.html';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dateOf = t => { const d = new Date(t); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const PAY = `To carry on, open Vdex on a computer (${APP}), go to Team and choose Pay to carry on.`;
const KEEP = 'To keep a copy, open Vdex, go to Team and choose Download everything.';
const READ = 'Everyone in the team can still read everything and use Download everything; nothing can be changed.';

// kind → (data) → [subject, paragraph, …]. `data` is only ever what alarms.mjs worked out: times and counts.
const WORDS = {
  'trial-ending': d => [`Your team's free trial on Vdex ends on ${dateOf(d.ends)}`,
    `Your team's ${BILLING.trialDays}-day free trial on Vdex ends on ${dateOf(d.ends)}.`,
    `To keep the team editable after that, open Vdex on a computer (${APP}), go to Team and choose Buy.`,
    `If you do nothing, the team becomes read-only on that day. ${READ} A team that stays unpaid is deleted from Vdex's server on ${dateOf(d.deleteOn)}.`],
  'trial-ended': d => ['Your team\'s free trial on Vdex has ended',
    `The free trial has ended, so your team on Vdex is read-only from today. ${READ}`,
    PAY,
    `If the team is not paid for, it will be deleted from Vdex's server on ${dateOf(d.deleteOn)}. We will email you on each of the last 7 days before that.`],
  'unpaid-ending': d => [`Your team on Vdex will be deleted on ${dateOf(d.deleteOn)}`,
    `Your team on Vdex was started without a free trial and has not been paid for, so it is read-only. It will be deleted from Vdex's server on ${dateOf(d.deleteOn)}.`,
    `To keep it, open Vdex on a computer (${APP}), go to Team and choose Buy before that day.`,
    KEEP],
  'card-failing': () => ['The payment for your team on Vdex did not go through',
    'The card for your team\'s Vdex subscription was declined. Stripe will try again over the next days, and the team stays fully usable meanwhile.',
    'To keep the team editable, update the card. Payments for Vdex teams are handled by Link, the payment service named on your receipt: sign in there with the email address you paid with and change the payment method.',
    'If the payment still cannot be taken, the team becomes read-only. Nothing is deleted then, and we will tell you first.'],
  readonly: d => ['Your team on Vdex is now read-only',
    `Your team's Vdex subscription has ended, so the team is read-only from today. ${READ}`,
    PAY,
    `If the team is not paid for, it will be deleted from Vdex's server on ${dateOf(d.deleteOn)}. We will email you on each of the last 7 days before that.`],
  'last-week': d => [`Your team on Vdex will be deleted on ${dateOf(d.deleteOn)}`,
    `Your team on Vdex is read-only and has not been paid for. It will be deleted from Vdex's server on ${dateOf(d.deleteOn)}, ${d.days === 1 ? 'tomorrow' : 'in ' + d.days + ' days'}. After that it cannot be brought back.`,
    PAY,
    `${KEEP} The Team page also offers Archive now for old bookings.`],
  'over-seats': d => ['Your team on Vdex has more members than seats',
    `Your team has ${count(d.members, 'member', 'members')} and ${count(d.invitations, 'invitation', 'invitations')} for ${count(d.seats, 'seat', 'seats')}. New invitations cannot be made until there is room.`,
    `Remove someone or add seats by ${dateOf(d.readonlyOn)}${d.last ? ', ' + count(d.days, 'day', 'days') + ' from now' : ''}. Otherwise the team becomes read-only for its members on that day. You, the admin, can still edit, remove members and cancel invitations. Nobody is removed and nothing is deleted.`,
    `To add seats, open Vdex on a computer (${APP}), go to Team and choose Add seats.`],
  deleted: () => ['Your team on Vdex has been deleted',
    'Your team on Vdex was not paid for, so it has now been deleted from Vdex\'s server, as our earlier emails said.',
    'Copies on your devices stay there, read-only, until you remove them: open Vdex and choose Remove from this device.',
    `You can start a new team with this address at any time (${APP}), without another free trial.`],
};
export const NOTICES = Object.keys(WORDS);
// A notice's email, or null for a kind that is not one of these (so the queue drops it).
export function noticeMail(kind, data = {}) {
  if (!Object.prototype.hasOwnProperty.call(WORDS, kind)) return null;
  const [subject, ...lines] = WORDS[kind](data || {});
  const link = text => esc(text).split(APP).join(`<a href="${APP}">${APP}</a>`);
  return { subject, text: lines.join('\n\n') + '\n', html: lines.map(l => `<p>${link(l)}</p>`).join('') };
}
// S1's queue asks for a queued notice's words through this (hooks.mail), at the moment it is about to send it. A
// last-week warning says how long is left on the day it goes, which is the day after it was queued when that day had
// no email left for it: it then is that day's warning, so there is never a second one the same day.
export function mail(team, kind, data) {
  if (kind !== 'last-week') return noticeMail(kind, data);
  const v = view(team), t = clock(team), from = v.deleteOn - BILLING.lastWeekDays * DAY;
  if (v.state !== 'readonly' || t < from || t >= v.deleteOn) return noticeMail(kind, data);
  const slot = Math.floor((t - from) / DAY), bill = load(team);
  if (!(bill.lw && bill.lw.on === v.deleteOn && bill.lw.n > slot)) { bill.lw = { on: v.deleteOn, n: slot + 1 }; save(team, bill); }
  return noticeMail(kind, { deleteOn: v.deleteOn, days: BILLING.lastWeekDays - slot });
}

// The notices a team is due now, from its record and the state a device would be shown. Each has a mark (`key`,
// `value`): once told, it is not told again for the same day, end or deadline. Nothing here sends anything.
export function noticesDue(bill, v, t) {
  const out = [], told = bill.told || {};
  const add = (kind, key, value, data) => { if (told[key] !== value) out.push({ kind, key, value, data }); };
  if (v.state === 'trial' && t >= v.trialEnds - 3 * DAY) add('trial-ending', 'trialEnding', v.trialEnds, { ends: v.trialEnds, deleteOn: v.trialEnds + BILLING.readonlyDays * DAY });
  if (v.state === 'late') add('card-failing', 'late', v.lateSince, {});
  if (v.state === 'unpaid' && t >= v.deleteOn - BILLING.unpaidWarnDays * DAY) add('unpaid-ending', 'unpaidEnding', v.deleteOn, { deleteOn: v.deleteOn });
  if (v.state === 'readonly') {
    add(bill.stop === 'trial' ? 'trial-ended' : 'readonly', 'stopped', v.readonlySince, { deleteOn: v.deleteOn });
    // The last week: one email for each of the 7 days before deletion, the first a week before to the hour.
    const from = v.deleteOn - BILLING.lastWeekDays * DAY, n = bill.lw && bill.lw.on === v.deleteOn ? bill.lw.n : 0;
    if (t >= from && t < v.deleteOn) { const slot = Math.floor((t - from) / DAY); if (n <= slot) out.push({ kind: 'last-week', lw: { on: v.deleteOn, n: slot + 1 }, data: { deleteOn: v.deleteOn, days: BILLING.lastWeekDays - slot } }); }
  }
  if (v.over) {
    const d = { members: v.members, invitations: v.invitations, seats: v.seats, readonlyOn: v.over.readonlyOn };
    add('over-seats', 'over0', v.over.since, d);
    if (t >= v.over.since + 11 * DAY && t < v.over.readonlyOn) add('over-seats', 'over11', v.over.since, { ...d, last: true, days: Math.max(1, Math.ceil((v.over.readonlyOn - t) / DAY)) });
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
  const later = at.filter(x => x > t);
  return later.length ? Math.min(...later) : null;
}
