// Vdex for Organisations: the people of a team, as its Team page shows them (docs/organisations-design.md §6.6, §7.6,
// §11, §13, §15.4, §22.5: track U2). Who is in the team, with their pages and devices and each device's safety code,
// which every member may see (DOC-8); and, for the admin, what changes them: inviting (by email or by a join link),
// sending an invitation again or cancelling it, letting a device in or refusing it, a member's pages, removing a device
// or a member (the keys change after either, and the screen waits for it), Approve each device myself, and a new
// recovery key. The notices of §22.5, every one in words, and the words for every refusal the server or this device
// can give: a person never sees a code name alone. Reached only by import(), from js/pages/team.js.
import { h, sheet, toast, announce } from '../util.js';
import * as U from '../util.js';
import * as store from '../store.js';
import { enabled as pinSet, askSecret, checkPin } from '../lock.js';
import { PAGES, PAGE_LABEL, PAGE_NEEDS, DEFAULT_PAGES, LIMITS, TIMES, scopeLabel, ENTERPRISE } from './proto.js';
import { scopesOf } from './log.js';
import * as outbox from './outbox.js';
import { safetyCode } from './keys.js';
import { css, storeApp, STOPPED } from './where.js';
import * as D from './depts.js';
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const wait = ms => new Promise(r => setTimeout(r, ms));
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Dates as the server's emails write them (cloudflare/org/notices.mjs): a deadline takes effect at 12:00 UTC on the day
// after the date named, so `lastDay` names the day before the moment (§12.5).
// A missing time (null, 0) names no date: never 1 January 1970.
export const dateOf = t => { if (t == null || !Number(t)) return ''; const d = new Date(Number(t)); return isNaN(d) ? '' : d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
export const lastDay = t => (Number(t) ? dateOf(Number(t) - TIMES.day) : '');
export const STORE = 'This team’s subscription is managed by its admin. It can’t be bought or changed in this app.';
const JOIN_AT = 'vdex.crowmade.app/index.html#team=join';
const CONNECT = 'Check the connection and try again.';

/* ------------------------------------------------ who and what, in words ------------------------------------------------ */
const nameOf = (team, mid) => { const m = team && mid ? team.member(mid) : null; return (m && (m.name || m.email)) || ''; };
const who = (team, mid, fallback = 'A member') => nameOf(team, mid) || fallback;
const teamName = team => (team && team.name) || 'Your team';
const KIND = { web: 'Website', play: 'Android app', ios: 'iPhone app', desktop: 'Desktop app' };
export const deviceName = d => (d && (d.label || KIND[d.kind])) || 'A device';
const pageList = pages => (pages || []).filter(p => PAGES.includes(p)).map(p => PAGE_LABEL[p]).join(', ') || 'No pages';
// A safety code: five groups of five digits, read out one digit at a time by a screen reader.
export const codeEl = code => (code ? h('p', { class: 'org-code', role: 'img', 'aria-label': 'Safety code: ' + code.replace(/\s+/g, ', ').replace(/\d/g, d => d + ' ').trim() }, code.split(' ').map(g => h('span', { 'aria-hidden': 'true' }, g))) : h('p', { class: 'muted small' }, 'Its safety code is being worked out.'));
// The safety code of a device this device has not worked out yet (it is the same everywhere: from the team and the device).
const codes = new Map();
async function codeOf(team, did, known) {
  if (known) return known;
  if (!codes.has(did)) codes.set(did, safetyCode(team.tid, did).catch(() => ''));
  return codes.get(did);
}
function safetyEl(team, did, known) {
  if (known) return codeEl(known);
  const el = h('div', null, codeEl(''));
  codeOf(team, did, '').then(c => { if (c) el.replaceChildren(codeEl(c)); });
  return el;
}

/* ------------------------------------------------ refusals, in words ------------------------------------------------ */
// Every code the server can answer (proto.js ERR), the device's own (offline, timeout, cancelled), the log's
// (OrgLogError, LOG_ERRORS), the keys' (KeyError) and what a device refuses when it opens something (REFUSED): each in
// words that say what happened and what to do next. `c`: { team, email, name, seats } to name things.
const SERVER_WORDS = {
  'not-ready': () => 'Teams are switched off for now. Your work on this device is safe. Try again later.',
  closed: () => 'Teams are switched off for now. Your work on this device is safe. Try again later.',
  beta: () => 'Teams are not open to everyone yet, and this address is not on the list.',
  apps: () => (storeApp() ? STORE : 'That can’t be done in this app. Do it in Vdex on a computer.'),
  proto: () => 'This Vdex is out of date for teams. Close it, open it again so it updates, and try once more.',
  terms: () => 'This Vdex is out of date for teams. Close it, open it again so it updates, and try once more.',
  'bad-request': () => 'Vdex could not do that. Close this and try again. If it happens again, use Report a problem in Settings.',
  method: () => 'Vdex could not do that. Close this and try again. If it happens again, use Report a problem in Settings.',
  'too-large': () => 'That is too large to send. Make it shorter and try again.',
  'not-found': () => 'That is not there any more: someone may have changed it. Close this and look again.',
  unauthorised: () => 'This device is signed out of the team. Use Sign in again, under the top bar or in Settings → Account, then try once more.',
  forbidden: () => 'Only your admin can do that.',
  banned: () => 'Vdex’s weekly licence check has stopped this sign-in, after finding it shared four weeks in a row. If that is wrong, reply to support@crowmade.app: a person reads every reply and can lift it.',
  server: () => 'Something went wrong on Vdex’s server, and nothing was changed. Try again in a few minutes.',
  busy: () => 'Vdex is busy just now. Wait a minute and try again.',
  'busy-day': () => 'That is as often as this can be done in one day. Try again tomorrow.',
  'mail-cap': () => 'Vdex has sent all the emails it can for this just now. Try again tomorrow, or make a join link instead.',
  'digest-off': () => 'Vdex is not sending email summaries just now.',
  enterprise: c => (c.admin && !storeApp() ? 'That needs Enterprise. Add it in Team → Team settings.' : 'That needs Enterprise. Ask your admin.'), // (B6)
  'admins-max': () => `A team can have ${ENTERPRISE.admins} admins at most. Make one of them a member first.`,
  'primary-only': () => 'Only the team’s primary admin can do that.',
  handover: () => 'The new primary admin has to make new recovery words first. Until then the team takes nothing.',
  'domain-held': () => 'Another team has already proven that domain.', // (B6: js/org/domains.js says more)
  'domain-proof': () => 'That domain is not proven. See Company sign-in on the Team page.',
  'strict-needed': () => 'This needs an admin to approve each new device. Turn on Approve each device myself first.',
  // Company sign-in (B6): the sign-in screens and the setup card say more.
  'sso-strict': () => 'New devices cannot be let in automatically while company sign-in is on: an admin approves each one.',
  'sso-relink': () => 'That address is linked to another company account. An admin can unlink the old one, on the Team page.',
  'sso-link': () => 'Company sign-in cannot be used for that. Use an emailed code.', // (first-use.js says more, by its `why`)
  'sso-only': () => 'Your team signs in with your company. Sign in again with your company account.',
  'feeds-off': () => 'The team’s admin has turned calendar links off for the whole team.',
  'links-full': () => 'There are as many live client links as there may be. Revoke one first.', // (B5a)
  clock: () => 'This device’s clock is too far from the right time. Set the date and time to automatic, then try again.',
  code: () => 'That code is not right. Check the email and type it again.',
  tries: () => 'That was too many wrong codes. Ask for a new code.',
  head: () => 'Someone else changed the team at the same moment. Try again.',
  conflict: () => 'Someone else changed the team at the same moment. Try again.',
  epoch: () => 'The team’s keys changed at that moment. Wait a few seconds and try again.',
  replay: () => 'That was sent already. Nothing more needs doing.',
  'bad-entry': () => 'Vdex’s server did not accept that change from this device. Close Vdex, open it again, and try once more.',
  'bad-wrap': () => 'A key could not be handed over. Try again. If it happens again, tell your admin.',
  'wrap-refused': () => 'A key could not be handed over. Try again. If it happens again, tell your admin.',
  'read-only': c => (c.admin ? `${teamName(c.team)} is read-only, so nothing can be changed. ${storeApp() ? STORE : 'Pay to carry on: Team → Team settings.'}` : `${teamName(c.team)} is read-only, so nothing can be changed. Ask your admin.`),
  'over-seats': c => (c.admin ? `${teamName(c.team)} has more members than seats. ${storeApp() ? 'Remove someone first.' : 'Remove someone or add seats.'}` : `${teamName(c.team)} has more members than seats, so it is read-only for members until your admin sorts it out.`),
  seats: c => (c.seats ? `All ${c.seats} seats are taken.` : 'Every seat is taken.') + (c.admin ? (storeApp() ? ' Remove someone first.' : ' Remove someone or add seats.') : ' Ask your admin.'),
  'quota-text': () => 'The team’s room for text is full. Delete what is not needed any more, or archive old bookings.',
  'quota-files': () => 'The team’s room for files is full. Delete files in chats that are not needed, or archive old bookings.',
  'quota-free': c => (c.admin && !storeApp() ? 'A team that is not paid for has less room, and it is full. It gets more once it is paid for: Team → Team settings.' : 'A team that is not paid for has less room, and it is full. Ask your admin.'),
  'file-size': () => 'That file is too large to send.',
  devices: c => `${c.name || 'This member'} already uses the team on ${LIMITS.devicesPerMember} devices. Remove one of them first.`,
  'too-new': () => 'That was made by a newer Vdex. Update Vdex on this device, then try again.',
  'other-team': () => 'This address is already in another team. They have to leave it first.',
  'not-invited': () => 'That device’s request is not there any more. They can ask again from their device.',
  invited: c => `${c.email || 'That address'} is already invited. Send the invitation again?`,
  member: c => `${c.name || 'That person'} is already in the team.`,
  self: () => 'That is your own address.',
  expired: () => 'That invitation has run out. Cancel it and invite them again.',
  'in-team': () => 'That address is in a team already. They have to leave it first.',
  removed: c => `You are no longer in ${teamName(c.team)}.`,
  alert: c => `Vdex has stopped syncing with ${teamName(c.team)} on this device, so nothing about the team can be changed here. Use Check again first, or ask your admin.`,
  'file-gone': () => 'A file it named was not kept on the server: send it again.',
  ended: c => `${teamName(c.team)} has been deleted.`,
  offline: () => 'Vdex could not reach its server. ' + CONNECT,
  timeout: () => 'Vdex’s server took too long to answer. ' + CONNECT,
  cancelled: () => 'That was stopped before it finished. Try again.',
};
// The same codes with a `why` that says more ('code why'): the staff list from a company's provider (B6, Part C).
const WHY_WORDS = {
  'seats open': () => `${LIMITS.invitationsOpen} invitations are out already, which is the most at once. Invite more as people join, or cancel some in Members.`,
  'sso-strict scim': () => 'Your staff list needs an admin to approve each new device. Switch its token off first, in Staff list.',
  'forbidden held': c => `${c.name ? c.name + ' is' : 'They are'} locked out. Let them back in first, in Staff list.`,
  'conflict handover': () => 'The team has changed since you were asked to take over. The primary admin must open Vdex once, and then you can accept.',
  'conflict token': () => 'Another admin changed the token a moment ago. Look again first.',
  'unauthorised held': c => STOPPED(teamName(c.team)), 'removed held': c => STOPPED(teamName(c.team)),
};
const LOG_WORDS = {
  chain: 'This device’s copy of the team’s history is behind. Wait a moment and try again.',
  time: 'This device’s clock is too far from the right time. Set the date and time to automatic, then try again.',
  sig: 'That was not signed as the team needs. Close Vdex, open it again, and try once more.',
  signer: 'This device may not sign that for the team.',
  admin: 'Only your admin can do that.',
  member: 'That person is not in the team any more.',
  pages: 'Money needs Bookings: tick Bookings too.',
  devices: `That member already uses the team on ${LIMITS.devicesPerMember} devices. Remove one of them first.`,
  'known-device': 'That device is in the team already.',
  expired: 'That invitation has run out. Cancel it and invite them again.',
  via: 'That device cannot be let in this way. Ask them to try again.',
  req: 'That request to join is not right. Ask them to try again from their device.',
  proof: 'That could not be proved to the team. Close Vdex, open it again, and try once more.',
  'not-due': 'That key does not need changing now.',
  epoch: 'The team’s keys changed at that moment. Wait a few seconds and try again.',
  recovering: 'Make your new recovery key first: until then the team takes nothing.',
  ended: 'This team has been deleted.',
  format: 'Vdex could not do that. Close this and try again. If it happens again, use Report a problem in Settings.',
  'bad-wrap': 'A key could not be handed over. Try again. If it happens again, tell your admin.',
  'admins-max': `A team can have ${ENTERPRISE.admins} admins at most. Make one of them a member first.`, // (B6)
  'primary-only': 'Only the team’s primary admin can do that.',
  handover: 'The new primary admin has to make new recovery words first. Until then the team takes nothing.',
};
const KEY_WORDS = 'A key could not be opened on this device. Close Vdex, open it again, and try once more. If it happens again, tell your admin.';
// What a device refuses when it opens something another device wrote (REFUSED): it is not taken.
export const REFUSED_WORDS = {
  format: 'it was not in a form Vdex can read',
  sig: 'it was not signed by a device of the team',
  writer: 'it came from a device that may not change it',
  kind: 'it is of a kind this Vdex does not know: update Vdex on this device',
  shape: 'it held something it should not, which was left out',
  'stale-head': 'it named the team’s history from too long ago',
  replay: 'it was an older version sent again',
  chain: 'it did not follow on from what came before it',
  hole: 'a part before it is missing, and Vdex is fetching it again',
  ahead: 'it named team history the server has not shown this device',
  epoch: 'it was sealed with a key this device does not have',
  size: 'it was larger than a team may send',
  merge: 'it could not be put together with the copy on this device',
};
// say(error, context) → words. Never a code name alone, never nothing.
export function say(e, c = {}) {
  const ctx = { ...c, admin: c.admin != null ? c.admin : !!(c.team && c.team.can && c.team.can('admin')), seats: c.seats || (c.team && c.team.billing && c.team.billing.seats) || 0 };
  const code = e && typeof e.code === 'string' ? e.code : typeof e === 'string' ? e : '';
  const kind = e && e.name;
  if (kind === 'OrgLogError' && LOG_WORDS[code]) return LOG_WORDS[code];
  if (kind === 'KeyError') return KEY_WORDS;
  if (kind === 'CacheError') return code === 'locked' ? 'Unlock Vdex first, then try again.' : 'This device’s copy of the team could not be read. Close Vdex and open it again.';
  if (code === 'bad-request' && e && e.body && e.body.why) return BUY_WHY[e.body.why] || SERVER_WORDS['bad-request'](ctx);
  if (code === 'seats' && e && e.body && e.body.why === 'guests') return `${teamName(ctx.team)} has all the guests it can have (${LIMITS.guestsFree}; a guest takes no seat). ` + (ctx.admin ? 'Remove a guest, or make one a member, first.' : 'Ask your admin.');
  const why = e && e.body && typeof e.body === 'object' ? e.body.why : '', more = typeof why === 'string' && Object.prototype.hasOwnProperty.call(WHY_WORDS, code + ' ' + why) && WHY_WORDS[code + ' ' + why];
  if (more) return more(ctx);
  if (SERVER_WORDS[code]) return SERVER_WORDS[code](ctx);
  if (REFUSED_WORDS[code]) return 'Vdex did not take it: ' + REFUSED_WORDS[code] + '.';
  return 'Vdex could not do that. ' + CONNECT;
}
// A message whose files the server no longer had (an upload no message named for 7 days): which, in words.
export const fileGone = names => (names.length === 1 ? `The file “${String(names[0]).slice(0, 80)}” was not kept on the server: send it again.` : `The files ${names.slice(0, 5).map(n => `“${String(n).slice(0, 80)}”`).join(', ')} were not kept on the server: send them again.`);
// POST buy's `why` (§12.3).
const BUY_WHY = {
  paid: 'The team is paid for already: its subscription runs on. Nothing was charged.',
  link: 'Your payment can still be completed at Link, where you paid. Do that instead of paying again.',
  'base-first': 'Seats are added to a team that is paid for. Buy the subscription first.',
  'seat-subs': 'This team has bought seats as many times as it can. To change its seats, write to support.',
  'seats-max': 'This team has all the extra seats a team can have (200). Nothing was charged.',
  'ent-held': 'This team is on Enterprise already: its subscription runs on. Nothing was charged.', // (B6)
};

/* ------------------------------------------------ out of the team ------------------------------------------------ */
// While this device is out of its team (the history alert, removed, or the team deleted) it cannot sign for the team
// (§7.6, §11.7): nothing that would is offered, and an act called anyway is refused before any PIN, sheet or request.
export const out = team => (team && team._ && team._.gone) || '';
export const outWords = team => (out(team) === 'alert' ? `Vdex has stopped syncing with ${teamName(team)} on this device, so nothing about the team can be changed here. Use Check again first, or ask your admin.`
  : `${teamName(team)} cannot be changed from this device any more.`);
export const refusedOut = team => { if (!out(team)) return false; toast(outWords(team)); return true; };

/* ------------------------------------------------ the PIN ------------------------------------------------ */
// Asked before the five acts of §22.5: letting an admin device in, a new recovery key, turning strict mode off,
// removing a member, deleting the team. A device with no PIN has nothing to ask. → true to go on.
export async function pinOk(what) {
  if (!pinSet()) return true;
  const pin = await askSecret({ title: 'Your PIN', intro: `Type this device’s PIN to ${what}.` });
  if (pin == null) return false;
  if (await checkPin(pin)) return true;
  toast('That PIN is not right. Nothing was changed.');
  return false;
}

/* ------------------------------------------------ sheets, one step at a time ------------------------------------------------ */
// A sheet whose body is replaced step by step. Each step's title names the dialog; the focus goes to its first box,
// else to the dialog itself, so a screen reader reads the step from its start.
export function flow(title, { keeps = false } = {}) {
  const body = h('div', { class: 'org-flow org-people stack' }), said = h('p', { class: 'org-say', role: 'alert' });
  const F = {
    alive: true,
    step(name, ...kids) {
      if (!F.alive) return;
      F.s.el.setAttribute('aria-label', name); F.s.el.querySelector('.sheet-head h2').textContent = name;
      said.textContent = '';
      body.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false), said);
      const first = body.querySelector('input:not([type=checkbox]):not([type=radio]), textarea');
      if (first) first.focus(); else { F.s.el.tabIndex = -1; F.s.el.focus({ preventScroll: true }); }
    },
    say(text) { said.textContent = ''; setTimeout(() => { said.textContent = text || ''; }, 30); },
    close() { if (F.alive) F.s.close(); },
  };
  F.s = sheet(title, body, { dismissOnBackdrop: !keeps, onClose: () => { F.alive = false; if (F.onClose) F.onClose(); } });
  F.s.el.classList.add('org-sheet');
  return F;
}
// A button for something that takes a while: out of reach meanwhile, and what went wrong said under the step.
export const act = (F, label, fn, cls = 'btn primary', c = {}) => {
  const b = h('button', { class: cls, type: 'button', onclick: async () => {
    if (b.disabled) return; b.disabled = true; F.say('');
    try { await fn(); } catch (e) { if (!(e && e.said)) console.warn('org:', e); F.say(e && e.said ? e.message : say(e, typeof c === 'function' ? c() : c)); } finally { b.disabled = false; }
  } }, label);
  return b;
};
export const said = text => Object.assign(new Error(text), { said: true });
const field = (id, label, input, hint) => h('div', { class: 'field wide' }, h('label', { for: id }, label), input, hint ? h('span', { class: 'muted small', id: id + '-hint' }, hint) : null);
const closeBtn = (F, label = 'Close') => h('button', { class: 'btn ghost', type: 'button', onclick: () => F.close() }, label);
const onEnter = (input, btn) => input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); btn.click(); } });
// Copy a text, saying whether it worked.
async function copy(text, what) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast(`Could not copy. Select the ${what.toLowerCase()} and copy it yourself.`); } }

/* ------------------------------------------------ the keys change ------------------------------------------------ */
// After a member or a device is removed, or a page taken away, each key they held is replaced (§7.4), so what is
// written from now on cannot be read with the old one. This device changes the keys it holds at once (a key of pages
// it does not hold is changed by a device that holds it): this waits until none of those is due any more (a minute at
// most) and says how it went. In a tab that follows another, the leading tab signs the entry and changes the keys, and
// tells every tab to read the cache again each time the log moves (sync.js); this tab judges by what it reads: first
// the entry itself (the history past `since`, its number before the act), then the keys.
// → 'done' | 'later' | 'stopped' (this device stopped syncing with the team meanwhile).
const dueMine = team => { const st = team.state, sc = (st && st.scopes) || {}; return scopesOf(st, team.me.did).filter(s => sc[s] && sc[s].due); };
export async function keysChange(team, F, since = -1) {
  const x = team._ || {}, until = Date.now() + 60000; let kick = 0;
  if (F) F.say('');
  for (;;) {
    if (x.gone) return 'stopped';
    const follows = x.leader === false;
    if ((!follows || team.head().n > since) && !dueMine(team).length) return 'done';
    if (Date.now() >= until) return 'later';
    if (Date.now() >= kick) {
      kick = Date.now() + 5000;
      if (!follows) { try { outbox.drain(team).catch(() => {}); } catch { /* the outbox is not there yet */ } }
    }
    await wait(250);
  }
}
const KEYS_DONE = 'The keys are changed: what is written from now on is closed to them.';
const KEYS_LATER = 'The keys are not changed yet. Vdex changes them as soon as it can reach its server: keep Vdex open, or open it again soon.';
const KEYS_STOPPED = 'The keys are not changed yet: Vdex stopped syncing with the team on this device meanwhile. Use Check again on the Team page; the keys are changed once it syncs again.';
const keysSaid = (r, whom) => (r === 'done' ? KEYS_DONE.replace('them', whom) : r === 'stopped' ? KEYS_STOPPED : KEYS_LATER);

/* ------------------------------------------------ notices ------------------------------------------------ */
// The notices of §22.5, each in words, with what can be done about it. A kind this build has no words for is shown
// with its own text, or a line that names it: never dropped.
const MAIL_WHAT = { invite: 'invitation email', device: 'new-device email', code: 'sign-in code email', 'trial-ending': 'email about the trial ending', 'trial-ended': 'email about the trial ending', 'unpaid-ending': 'email about the team being deleted', 'card-failing': 'email about a declined card', readonly: 'email about the team being read-only', 'last-week': 'email about the team being deleted', 'over-seats': 'email about seats', deleted: 'email about the team being deleted', 'scim-left': 'email about people your provider has removed', 'scim-token': 'email about your staff list’s token', 'saml-ends': 'email about your company’s sign-in certificate running out' };
const CHECK_FOUND = { shared: 'one member’s sign-in used from two countries in the same hours', devices: 'many new devices on one member’s sign-in', seats: 'members taken out and others let in, more than usual', paid: 'more used than is paid for' };
export function noticeWords(team, n) {
  const name = who(team, n.mid), code = n.safety ? ` Its safety code is ${n.safety}.` : '';
  switch (n.kind) {
    case 'history': return `${name}’s device and this device do not agree about the team’s history. If ${nameOf(team, n.mid) || 'they'} did not do this on purpose, tell your admin.`;
    case 'ahead': return `${name}’s device sent something that names team history the server has not shown this device. Tell your admin.`;
    // (the admin is the one who can shut a device out: a member is told to tell them, the admin what to do)
    case 'device': return team.can('admin') ? `A new device joined as ${name}.${code} If you did not expect it, compare its safety code with ${nameOf(team, n.mid) || 'them'}, and remove it if it is not theirs.`
      : `A new device joined as ${name}.${code} If you did not expect this, tell your admin.`;
    case 'gave-keys': return team.can('admin') ? `This device let ${name}’s new device in and gave it the keys to their pages.${code} If you did not expect a new device for ${nameOf(team, n.mid) || 'them'}, compare its safety code with them, and remove it if it is not theirs: that changes the keys and shuts it out.`
      : `This device let ${name}’s new device in and gave it the keys to their pages.${code} If you did not expect a new device for ${nameOf(team, n.mid) || 'them'}, tell your admin: only your admin can shut it out.`;
    case 'handover': return `${name} asks you to take over as the team’s primary admin. Accepting makes you a new recovery key, which only you will hold.`;   // (B6)
    case 'join': return `${name} asks to add a device. Compare the code${n.safety ? ' ' + n.safety : ''} with them, then Let in or Refuse.`;
    case 'scim': return staffWords(team, n);   // (B6: the staff list)
    case 'deleted-over': return 'Something you deleted had been changed by someone else. It stays deleted.';
    case 'lost-key': return `A new key for ${scopeLabel(n.s)} never reached this device. Vdex is making another.`;
    case 'wrap-refusals': return `${who(team, n.to, 'A member')}’s Vdex refused keys sent by ${who(team, n.by, 'another member')}’s ${plural(Number(n.n) || 1, 'time')}. One of their devices may not be what it says it is: compare their safety codes with them (Team → Members).`;
    case 'mail-failed': return `The ${MAIL_WHAT[n.what] || 'email about your team'}${n.mid && nameOf(team, n.mid) ? ' to ' + nameOf(team, n.mid) : ''} could not be sent.${n.what === 'invite' ? ' Send the invitation again from Members, or make a join link for them instead.' : ' Vdex tried three times.'}`;
    case 'check': { // the weekly licence check (§10.13): what it found, about whom, and how to contest it
      const names = (Array.isArray(n.mids) ? n.mids : []).map(m => nameOf(team, m) || 'a member').join(', '), out = (Array.isArray(n.banned) ? n.banned : []).map(m => nameOf(team, m) || 'a member').join(', ');
      const found = (Array.isArray(n.kinds) ? n.kinds : []).map(k => CHECK_FOUND[k] || k).join('; ');
      return `Vdex’s weekly licence check found ${found || 'something'}${names ? ` (${names})` : ''}. ${out ? `${out} can no longer sign in to any team.` : Number(n.week) ? `This is week ${Number(n.week)} in a row for the member it is about: if it keeps happening, Vdex will review it and may suspend their sign-in to every team.` : 'A finding about what the team pays for never stops anyone’s sign-in.'} If this is your team’s normal use, or you think it is wrong, reply to support@crowmade.app.`;
    }
    default: return (typeof n.text === 'string' && n.text.trim()) || `Your team has a notice for you (${String(n.kind || 'notice')}).`;
  }
}
// What the staff list a company's provider keeps asks of an admin (js/org/scim.js; B6, Part C). `what`: held, told, back,
// waiting or token. Without a mid: more people than are named. Whoever is not locked out: that is said first.
function staffWords(team, n) {
  const name = n.mid ? who(team, n.mid, 'Someone') : '', more = 'More people were removed in your staff list: see Staff list.';
  switch (n.what) {
    case 'held': return name ? `${name} was removed in your staff list and is locked out. Finish in Staff list.` : more;
    case 'told': return name ? `Vdex has not locked ${name} out. They were removed in your staff list: look in Staff list.` : more;
    case 'back': return `${name || 'Someone'} is back in your staff list, and still locked out.`;
    case 'waiting': return 'New people are waiting to be invited: see Staff list.';
    case 'token': return 'Your provider can no longer reach Vdex: the token was switched off. See Staff list.';
  }
  return 'Something changed in your staff list: see Staff list.';
}
// The history alert (§7.6): why this device stopped syncing with the team, in words. The shell's own note follows it,
// with Check again and Remove from this device (js/org/shell.js outNote()).
export const ALERT_WORDS = {
  log: 'An entry of the team’s history from the server did not check out on this device.',
  fork: 'Devices of two members sent things that name another history than the server shows this device.',
  rollback: 'The server showed this device an older history than it had seen before.',
  chain: 'The server’s history does not follow on from what this device holds.',
  'removed-unproven': 'The server said this device was removed, without the entries that prove it.',
  'ended-unproven': 'The server said the team was deleted, without the entries that prove it.',
};
export const alertWords = why => ALERT_WORDS[why] || 'The team’s history on the server does not match what this device saw.';

// Admin's problems: what this device refused when it opened something another device wrote (§8.3), since Vdex was
// opened. The engine keeps nothing of them; the page lists them for the admin.
const problems = new WeakMap();
export function watch(team) {
  if (problems.has(team)) return;
  const list = []; problems.set(team, list);
  // (Not saved says this device's own refused changes: an outbox key `id` and no `k`; the chat says its own messages)
  team.on('refused', d => { if (!d || d.item || d.room || (d.id !== undefined && !d.k)) return; list.push({ ...d, at: Date.now() }); if (list.length > 50) list.shift(); });
}
const problemText = (team, p) => {
  const by = p.by ? team.members().find(m => m.devices.some(d => d.did === p.by)) : null;
  const what = p.wrap ? `A key for ${scopeLabel(p.wrap.s)}` : 'A change';
  return `${what}${by ? ` from ${by.name || by.email || 'a member'}’s device` : ''} was not taken: ${REFUSED_WORDS[p.why] || 'it did not check out on this device'}.`;
};

// The Notices card: notices to read, conflicts to settle, what was not saved, and (for the admin) problems.
// `redraw()` draws the card again after something here changed it.
// A request to join is live while its member may still be let in: invited (and not run out) or a member, with a
// device the team has never seen. The server forgets a request when the invitation is cancelled or runs out, the
// member is removed, or another of the admin's devices answered it: then its notice is read here too, never left
// standing with two buttons that can only fail.
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const joinLive = (team, n) => { const st = team.state, m = st && has(st.members, n.mid) ? st.members[n.mid] : null; return !!m && (m.state === 'member' || (m.state === 'invited' && !(Number(m.exp) && Date.now() > Number(m.exp)))) && !has(st.seen, n.did); };
// So is one that asks this member for what is an admin's to do, once they are no admin; and the primary admin's request to
// take over, once whoever asked is the primary admin no more.
const noticeLive = (team, n) => (n.kind === 'join' ? team.can('admin') && joinLive(team, n) : n.kind === 'handover' ? team.can('admin') && n.mid === team.primary() && n.mid !== team.me.mid : true);
const tidyJoins = team => { for (const n of team.notices()) if (!n.seen && !noticeLive(team, n)) { try { Promise.resolve(team.seen(n.id)).catch(() => {}); } catch { /* read next time */ } } };
// Whoever is locked out by the staff list (`mids`) is let in by nobody meanwhile, and the server has forgotten their
// requests: those of `was` (the notices as that was asked) are gone from here too, not only read, so that one the same
// device makes once they are let back in is shown. → whether there was any
export function dropJoins(team, mids, was) {
  const x = team._, gone = x.notices.filter(n => n.kind === 'join' && !n.seen && mids.has(n.mid) && was.some(o => o.id === n.id)); if (!gone.length) return false;
  for (const n of gone) { x.notices.splice(x.notices.indexOf(n), 1); x.waiting.delete(n.did); x.joinsSeen.delete(n.did); }
  x.db.put('meta', 'notices', x.notices).catch(() => {}); return true;
}
const joinsWaiting = team => team.notices().filter(n => n.kind === 'join' && !n.seen && n.req && joinLive(team, n));
// What waits, for the Team page's closed groups: notices to read with the changes to settle or send again, and devices to let in.
export function needs(team) {
  tidyJoins(team);
  return { notices: team.notices().filter(n => !n.seen && noticeLive(team, n)).length + team.conflicts().filter(c => c.fields.length).length + team.notSaved().length, joins: team.can('admin') && !out(team) ? joinsWaiting(team).length : 0 };
}
// `extra`: rows of notices drawn elsewhere, as fresh ones (a guest's access ending: js/org/guest-ends.js, B2).
export function noticesCard(team, redraw, extra = []) {
  watch(team); tidyJoins(team);
  const all = team.notices().filter(n => n.seen || noticeLive(team, n)), fresh = all.filter(n => !n.seen).sort((a, b) => b.at - a.at), old = all.filter(n => n.seen).sort((a, b) => b.at - a.at).slice(0, 20);
  const admin = team.can('admin'), me = team.me, acts = !out(team);
  const seenBtn = n => h('button', { class: 'btn ghost small', type: 'button', onclick: () => { team.seen(n.id); redraw(); } }, 'Done');
  const row = n => {
    const btns = [];   // (a device of the primary admin's is removed by the primary admin alone, B6: no Remove it for another admin)
    if (!acts) { if (n.kind !== 'join') btns.push(seenBtn(n)); }   // (out of the team: nothing that signs)
    else if (n.kind === 'handover' && admin) btns.push(adminsBtn('Accept', A => A.acceptSheet(team, redraw)));   // (B6: it stays until it is accepted, taken back or run out: this is the one way to accept)
    else if (n.kind === 'join' && admin && n.req) btns.push(h('button', { class: 'btn primary small', type: 'button', onclick: () => letIn(team, n, redraw) }, 'Let in or refuse'));
    else if ((n.kind === 'device' || n.kind === 'gave-keys') && n.did && ((admin && (n.mid !== team.primary() || me.mid === team.primary())) || n.mid === me.mid) && n.did !== me.did && stillThere(team, n.did)) btns.push(h('button', { class: 'btn danger small', type: 'button', onclick: () => removeDevice(team, n.mid, n.did, redraw) }, 'Remove it'), seenBtn(n));
    else if (n.kind === 'wrap-refusals' && admin) btns.push(h('button', { class: 'btn ghost small', type: 'button', onclick: async e => { e.target.disabled = true; try { await team._.req('wrapRefuse', { body: { clear: { by: n.by, to: n.to } } }); team.seen(n.id); redraw(); } catch (er) { e.target.disabled = false; toast(say(er, { team })); } } }, 'I have looked'));
    else if (n.kind === 'mail-failed' && n.what === 'invite' && admin && n.mid && (team.member(n.mid) || {}).state === 'invited') btns.push(h('button', { class: 'btn ghost small', type: 'button', onclick: () => memberSheet(team, n.mid, redraw) }, 'Open the invitation'), seenBtn(n));
    else if (n.kind === 'scim' && admin) btns.push(h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Open Staff list', onclick: () => import('./scim.js').then(S => S.show(), () => toast('That could not be loaded. Check the connection and try again.')) }, 'Open'), seenBtn(n));   // (B6)
    else if (n.kind !== 'join') btns.push(seenBtn(n));
    return h('li', { class: 'org-notice', 'data-kind': n.kind }, h('p', null, noticeWords(team, n)), btns.length ? h('div', { class: 'actions' }, btns) : null);
  };
  const conflicts = team.conflicts().filter(c => c.fields.length);
  const notSaved = team.notSaved();
  const probs = admin ? (problems.get(team) || []).slice(-10).reverse() : [];
  const kids = [];
  if (fresh.length || extra.length) kids.push(h('ul', { class: 'org-list' }, extra, fresh.map(row)));
  if (conflicts.length) kids.push(h('h3', null, 'Changes that met'), h('ul', { class: 'org-list' }, conflicts.map(c => conflictRow(team, c, redraw, acts))));
  if (notSaved.length) kids.push(h('h3', null, 'Not saved'), h('ul', { class: 'org-list' }, notSaved.map(i => notSavedRow(team, i, redraw, acts))));
  if (probs.length) kids.push(h('h3', null, 'Problems'), h('ul', { class: 'org-list' }, probs.map(p => h('li', null, h('p', null, problemText(team, p))))));
  if (!kids.length) kids.push(h('p', { class: 'muted' }, 'Nothing new.'));
  if (old.length) kids.push(h('details', { class: 'org-earlier' }, h('summary', null, 'Earlier notices'), h('ul', { class: 'org-list' }, old.map(n => h('li', null, h('p', { class: 'muted' }, noticeWords(team, n)))))));
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-notices-h' }, h('h2', { id: 'org-notices-h' }, 'Notices', fresh.length + extra.length ? h('span', { class: 'chip-n' }, String(fresh.length + extra.length)) : null), kids);
}
const stillThere = (team, did) => team.members().some(m => m.devices.some(d => d.did === did));
// A conflict (§8.6): this device's value stood; theirs is shown and can be put back, field by field. Several on one
// record add up (the engine keeps them together), and two tabs of one browser can meet too: the later tab's value stands.
const KIND_NAME = { booking: 'a booking', crew: 'a crew member', gear: 'an item of equipment', kit: 'a kit', venue: 'a venue', policy: 'an insurance policy', log: 'a timecode log', tpl: 'a project template', chk: 'the checklist templates', bmoney: 'a booking’s money', cmoney: 'a contact’s rate', gmoney: 'an item’s maintenance costs', billing: 'the billing settings', pricelist: 'the price list', team: 'the team’s details', dir: 'a member’s details', dev: 'a device’s name', role: 'a crew role', cli: 'a client contact', cteam: 'a crew team', comp: 'a company' }; // (cli, cteam, comp: Contacts, 1.8.0)
const LIST_OF = { booking: 'bookings', crew: 'crew', gear: 'gear', kit: 'kits', venue: 'venues', policy: 'insurance', log: 'logs', tpl: 'projectTemplates', bmoney: 'bookings', cmoney: 'crew', gmoney: 'gear', cli: 'crew', cteam: 'crewTeams', comp: 'companies' };
function recordName(team, rid) {
  const [kind, id] = String(rid).split(/:(.*)/s), list = team.db && team.db[LIST_OF[kind]], r = Array.isArray(list) ? list.find(x => x && x.id === id) : null;
  const title = r && (r.title || r.name || r.label);
  return title ? `“${title}” (${(KIND_NAME[kind] || 'a record').replace(/^(a|an|the) /, '')})` : KIND_NAME[kind] || 'a record';
}
const show = v => (v === undefined ? 'nothing (it was taken out)' : v === null || v === '' ? 'empty' : typeof v === 'object' ? (v.title || v.name || v.label || JSON.stringify(v)).toString().slice(0, 120) : String(v).slice(0, 120));
const fieldName = path => path.filter(p => typeof p === 'string' && !/^[a-z0-9]{8,}$/i.test(p)).join(' → ') || 'a part';
function conflictRow(team, c, redraw, acts = true) {
  const fields = c.fields;
  if (!fields.length) return null;
  return h('li', { class: 'org-notice' },
    h('p', null, `Your change to ${recordName(team, c.rid)} and someone else’s met. ${fields.length === 1 ? 'Yours stands.' : `Yours stand, in ${fields.length} places.`}`),
    h('ul', { class: 'org-fields' }, fields.map(f => h('li', null,
      h('p', null, h('strong', null, fieldName(f.path) + ': '), `yours: ${show(f.mine)}; theirs: ${show(f.theirs)}.`),
      h('div', { class: 'actions' },
        acts ? h('button', { class: 'btn ghost small', type: 'button', onclick: async e => { e.target.disabled = true; try { if (await team.useTheirs(c.rid, f.path, { theirs: f.theirs })) announce('Their change is back.'); } catch (er) { toast(say(er, { team })); } redraw(); } }, 'Use theirs') : null,
        h('button', { class: 'btn ghost small', type: 'button', onclick: async e => { e.target.disabled = true; try { if (await team.keepMine(c.rid, f.path, { theirs: f.theirs })) announce('Your change stays.'); } catch (er) { toast(say(er, { team })); } redraw(); } }, 'Keep mine'))))));
}
function notSavedRow(team, i, redraw, acts = true) {
  // (the engine names it as the person knows it: “its title” (its kind), or its kind alone, or 'a message')
  const what = String(i.what || (i.kind === 'msg' ? 'a message' : 'a change')).slice(0, 120), named = what.charAt(0).toUpperCase() + what.slice(1);
  const why = i.error === 'file-gone' && Array.isArray(i.files) && i.files.length ? fileGone(i.files) : say(i.error, { team });
  return h('li', { class: 'org-notice' },
    h('p', null, `${named} was not saved: ${why}`),
    i.text ? h('details', null, h('summary', null, 'What was typed'), h('pre', { class: 'org-waiting-text', tabindex: 0 }, i.text)) : null,
    h('div', { class: 'actions' },
      acts && i.error !== 'file-gone' ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await team.retry(i.id); redraw(); } }, 'Try again') : null, // (a file gone never comes back)
      i.text ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(i.text, 'Text') }, 'Copy') : null,
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await team.discard(i.id); redraw(); } }, 'Discard')));
}

/* ------------------------------------------------ members ------------------------------------------------ */
const stateWords = (m, team = null) => (m.role === 'admin' ? (team && team.admins && team.admins().length > 1 && m.mid === team.primary() ? 'Primary admin' : 'Admin') : m.state === 'invited' ? (m.link === true ? 'Join link, not used yet' : 'Invited') + (ROLE_WORD[m.role] ? ' as ' + ROLE_WORD[m.role].toLowerCase() : '') : ROLE_WORD[m.role] ? ROLE_WORD[m.role] + (m.until ? ' until ' + dateOf(m.until) : '') : 'Member');
// Whoever the staff list has locked out (B6), as an admin's device last read it (js/org/scim.js).
const LOCKED = 'Locked out: see Staff list', lockedOut = (team, mid) => !!(team.can('admin') && team._ && team._.staffHeld && team._.staffHeld.has(mid));
const ROLE_WORD = { freelancer: 'Freelancer', guest: 'Guest' }; // (B2: js/org/roles-ui.js)
const roles = () => import('./roles-ui.js');
// Up to three admins (B6, A2: js/org/admins-ui.js, loaded when a button needs it). Make admin only while the team is on
// Enterprise, or in the 30 days' grace after it ends (A4), as the server last said.
const enterpriseOn = team => { const b = team.billing; return !!b && (b.ent === true || Number(b.entGrace) > Date.now()); };
const adminsBtn = (label, fn) => h('button', { class: 'btn ghost', type: 'button', onclick: () => import('./admins-ui.js').then(fn).catch(() => toast('This could not be opened. Check the connection and try again.')) }, label);
const until = m => (m.exp ? ` · waits until ${dateOf(m.exp)}` : '');
// What stops once Enterprise's 30 days' grace are over (B6, A4): here and in Subscription (js/org/billing.js).
export const ENT_STOPS = 'After that Vdex takes no more changes from your staff list, company sign-in only is paused, and company sign-in settings, Frame.io links and new admins cannot be changed or added.';
// When Enterprise has ended: the Notices card's row for each admin while the team has more than one, or uses what stops. In the 30
// days' grace it says when what Enterprise adds pauses; after it, the admins are asked to step down to one (each admin
// after the first takes a seat). The server cannot make anyone a member again: only an admin's device signs that.
export function lapseRows(team, redraw = () => {}) {
  const b = team.billing, admins = team.admins ? team.admins() : [], primary = team.primary ? team.primary() : '';
  if (!b || b.ent === true || !team.can('admin') || out(team)) return [];
  const grace = Number(b.entGrace) > Date.now() ? Number(b.entGrace) : 0, x = team._ || {};
  if (admins.length < 2 && !(grace && (x.staffList || (x.company && x.company.only)))) return [];
  if (!grace && !(Number(b.entEnded) > 0)) return [];
  const me = team.me.mid, others = admins.filter(m => m !== primary).map(m => (team.member(m) || {}).name || (team.member(m) || {}).email || 'an admin').join(', ');
  const words = grace ? `Enterprise has ended. What it adds carries on until ${dateOf(grace)}. ${ENT_STOPS}${admins.length > 1 ? ' The team is then asked to go back to one admin.' : ''}`
    : me === primary ? `Enterprise has ended, and the team has ${admins.length} admins. Vdex asks the other admins (${others}) to step down: each admin after the first takes a seat. Open them in Members to make them members again.`
    : 'Enterprise has ended, so the team goes back to one admin. Please stop being an admin: each admin after the first takes a seat.';
  const btns = !grace && me !== primary ? [adminsBtn('Stop being admin', A => A.unmakeSheet(team, me, redraw))] : [];
  return [h('li', { class: 'org-notice', 'data-kind': 'ent-lapse', 'data-stage': grace ? 'grace' : 'ended' }, h('p', null, words), btns.length ? h('div', { class: 'actions' }, btns) : null)];
}
// The Members card: everyone's name and role, for every member (DOC-8); the admin also sees invitations, and Invite.
export function membersCard(team, redraw) {
  const admin = team.can('admin') && !out(team), all = team.members(), people = D.filtered(team, all.filter(m => m.state !== 'invited')), invited = all.filter(m => m.state === 'invited');
  const open = m => h('button', { class: 'org-person', type: 'button', 'aria-label': `${m.name || m.email || 'A member'}, ${stateWords(m, team)}${lockedOut(team, m.mid) ? ', ' + LOCKED : ''}${m.state === 'invited' ? '' : ', ' + plural(m.devices.length, 'device')}. Open`, 'data-fk': 'member-' + m.mid, onclick: () => memberSheet(team, m.mid, redraw) },
    h('span', { class: 'org-person-name' }, m.name || m.email || 'A member', m.mid === team.me.mid ? h('span', { class: 'muted' }, ' (you)') : null),
    h('span', { class: 'org-person-sub muted small' }, [stateWords(m, team) + (m.state === 'invited' ? until(m) : ''), lockedOut(team, m.mid) ? LOCKED : '', m.state === 'invited' ? '' : plural(m.devices.length, 'device'), m.role === 'admin' ? 'every page' : pageList(m.pages), D.namesOf(team, m).join(', ')].filter(Boolean).join(' · ')));
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-members-h' },
    h('div', { class: 'card-row wraps' }, h('h2', { id: 'org-members-h' }, 'Members'), admin ? h('div', { class: 'actions' }, people.length + invited.length > 1 ? h('button', { class: 'btn ghost', type: 'button', 'data-bulk-people': '', onclick: () => import('./bulk.js').then(b => b.peopleSheet(team, redraw), () => toast('Select several could not be loaded. Check the connection and try again.')) }, 'Select several') : null, h('button', { class: 'btn ghost', type: 'button', 'data-import-people': '', onclick: () => import('./import.js').then(m => m.sheet(team, 'people', redraw), () => toast('Import could not be loaded. Check the connection and try again.')) }, 'Import'), h('button', { class: 'btn primary', type: 'button', onclick: () => inviteSheet(team, redraw) }, 'Invite')) : null),
    D.filterRow(team, redraw),
    h('ul', { class: 'org-people-list' }, people.map(m => h('li', null, open(m)))),
    team.can('admin') && invited.length ? [h('h3', null, 'Invitations'), h('ul', { class: 'org-people-list' }, invited.map(m => h('li', null, open(m))))] : null,
    team.can('admin') ? null : h('p', { class: 'muted small' }, 'Every member of the team can see who is in it, their pages and their devices.'));
}

// One member: pages and devices with safety codes, for everyone; Change pages, Remove, Send again and Cancel for the admin.
export function memberSheet(team, mid, redraw = () => {}) {
  css('people');
  const F = flow('Member');
  const draw = () => {
    const m = team.member(mid);
    if (!m || m.state === 'gone') { F.step('Member', h('p', null, 'This person is not in the team any more.'), h('div', { class: 'actions' }, closeBtn(F))); return; }
    const admin = team.can('admin') && !out(team), mine = m.mid === team.me.mid && !out(team), title = m.name || m.email || 'A member';
    const devices = m.devices.map(d => h('li', { class: 'org-device' },
      h('p', null, h('strong', null, deviceName(d)), d.me ? ' (this device)' : '', d.label && KIND[d.kind] ? h('span', { class: 'muted' }, ' · ' + KIND[d.kind]) : null),
      safetyEl(team, d.did, d.safety),
      (admin || mine) && !d.me && m.state !== 'invited' ? h('div', { class: 'actions' }, h('button', { class: 'btn danger small', type: 'button', 'aria-label': `Remove ${deviceName(d)}`, onclick: () => removeDevice(team, m.mid, d.did, () => { redraw(); draw(); }) }, 'Remove')) : null));
    const acts = [];
    if (admin && team.admin.named) acts.push(h('button', { class: 'btn ghost', type: 'button', 'data-fk': 'org-name-' + m.mid, onclick: () => nameSheet(team, m.mid, () => { redraw(); draw(); }) }, mine && !m.name ? 'Add your name' : 'Change name'));
    if (admin && m.role !== 'admin') {
      acts.push(h('button', { class: 'btn ghost', type: 'button', onclick: () => pagesSheet(team, m.mid, () => { redraw(); draw(); }) }, 'Change pages'));
      acts.push(h('button', { class: 'btn ghost', type: 'button', onclick: () => roles().then(R => R.roleSheet(team, m.mid, () => { redraw(); draw(); })).catch(() => toast('This could not be opened. Check the connection and try again.')) }, 'Role and sharing'));
      if (m.state === 'invited') {
        if (m.link !== true) acts.push(act(F, 'Send again', async () => { await resend(team, F, m, () => { redraw(); draw(); }); }, 'btn ghost', { team, email: m.email }));
        acts.push(act(F, 'Cancel the invitation', async () => { await team.admin.uninvite(m.mid); toast(`The invitation to ${title} was cancelled.`); redraw(); F.close(); }, 'btn danger', { team }));
      } else acts.push(h('button', { class: 'btn danger', type: 'button', onclick: () => removeMember(team, m.mid, F, redraw) }, 'Remove from the team'));
      if (m.state !== 'invited' && m.role === 'member' && enterpriseOn(team) && !lockedOut(team, m.mid)) acts.push(adminsBtn('Make admin', A => A.makeSheet(team, m.mid, () => { redraw(); draw(); })));   // (B6: up to three admins)
      if (m.state !== 'invited') acts.push(h('button', { class: 'btn danger', type: 'button', onclick: () => import('./offboard.js').then(O => O.handOverSheet(team, m.mid, F, redraw)).catch(() => toast('This could not be opened. Check the connection and try again.')) }, 'Remove and hand over')); // (B2, idea 10)
    }
    // (B6) An admin other than the primary: made a member again, or taken out, by any admin; the primary steps down.
    const primary = team.primary ? team.primary() : '';
    if (admin && m.role === 'admin' && m.state === 'member' && m.mid !== primary) {
      acts.push(adminsBtn('Stop being admin', A => A.unmakeSheet(team, m.mid, () => { redraw(); draw(); })));
      if (!mine) acts.push(h('button', { class: 'btn danger', type: 'button', onclick: () => removeMember(team, m.mid, F, redraw) }, 'Remove from the team'));
    }
    if (admin && mine && m.mid === primary && team.admins && team.admins().length >= 2) acts.push(adminsBtn('Step down (choose who takes over)', A => A.stepDownSheet(team, () => { redraw(); draw(); })));
    F.step(title,
      h('p', null, [m.email && m.email !== title ? m.email : '', stateWords(m, team) + (m.state === 'invited' ? until(m) : ''), lockedOut(team, m.mid) ? LOCKED : ''].filter(Boolean).join(' · ')),
      h('h3', null, 'Pages'), h('p', null, m.role === 'admin' ? 'Every page: the admin has them all.' : m.role === 'freelancer' ? 'No pages: only the bookings shared with them' + (m.chat ? ', and the team’s chat.' : '.') : pageList(m.pages) + (m.role === 'guest' ? ', and the bookings shared with them. Read-only.' : '')),
      m.state === 'invited' ? (m.link === true ? h('p', { class: 'muted small' }, 'They join with the link you made. It works once.') : h('p', { class: 'muted small' }, 'They are added the next time someone in the team has Vdex open, after they sign in.')) : [
        h('h3', null, 'Devices'),
        devices.length ? h('ul', { class: 'org-list' }, devices) : h('p', { class: 'muted' }, 'No devices.'),
        h('p', { class: 'muted small' }, 'A safety code is the same on every device that shows it. Compare a code with the person it belongs to, out loud or face to face, to be sure a device is theirs.')],
      acts.length ? h('div', { class: 'actions' }, acts) : null,
      h('div', { class: 'actions' }, closeBtn(F)));
  };
  draw();
  // (drawn again by itself, it takes no focus: from a sheet over it, where a name is being typed, or from its own button)
  const live = () => {
    if (!F.alive) return;
    const el = document.activeElement, over = el && el !== document.body && !F.s.el.contains(el);
    if (over || !U.redrawKeeping) { draw(); if (over && el.isConnected) el.focus({ preventScroll: true }); } else U.redrawKeeping(F.s.el, draw);
  }, off = team.on('change', e => { if (F.alive && e && (e.log || (e.rids || []).includes('dir:' + mid))) unpressed(live); });
  F.onClose = off;
  return F;
}

// A member's name, as everyone in the team sees it: an admin changes anyone's, their own first of all.
const ownName = () => { const n = String(((store.personalDb ? store.personalDb() : {}).profile || {}).name || '').trim(); return n === 'Your Name' ? '' : n; };   // (the sample data's stand-in is no name)
// Is their crew card, and so their own calendar feed (feed.js), found by their name? A freelancer's or guest's always is.
const byName = (team, m) => {
  if (ROLE_WORD[m.role]) return !!m.chat;   // (without the team's chat their device is given no name)
  const low = v => String(v || '').trim().toLowerCase(), crew = (team.db && team.db.crew) || [];
  return !!m.name && !m.crew && !crew.some(c => m.email && low(c.email) === low(m.email)) && crew.some(c => low(c.name) === low(m.name));
};
export function nameSheet(team, mid, after = () => {}) {
  if (refusedOut(team)) return;
  css('people');
  const m = team.member(mid) || {}, me = mid === team.me.mid, title = me ? 'Your name' : 'Change name';
  const F = flow(title, { keeps: true }), box = h('input', { id: 'org-member-name', type: 'text', maxLength: LIMITS.nameChars, autocomplete: 'off', 'aria-describedby': 'org-member-name-hint', value: m.name || (me ? ownName() : '') });
  const go = act(F, 'Save', async () => {
    const v = box.value.trim(); if (!v) { box.focus(); throw said('Type a name.'); }
    const may = team.allows('edit'); if (may !== true) throw said(may);
    await team.admin.named(mid, v); after(); toast('The name is changed.'); F.close();   // (drawn again first: closing gives the focus to the button as it is now)
  }, 'btn primary', { team });
  onEnter(box, go);
  F.step(title, field('org-member-name', me ? 'Name' : `Name for ${m.name || m.email || 'this member'}`, box, 'Everyone in the team sees it.' + (byName(team, m) ? ` ${me ? 'Your' : 'Their'} calendar feed finds ${me ? 'your' : 'their'} bookings by it, so keep it the same as on ${me ? 'your' : 'their'} crew card.` : '')), h('div', { class: 'actions' }, go, closeBtn(F, 'Cancel')));
  return F;
}
// Whoever started a team before a start asked for their name has none: offered once at the top of the Team page, until a
// name is there or they say Not now on this device (NAME_KEY holds the team's id; space.js takes it away with the team).
const NAME_KEY = 'logi-team-name', offerShut = new WeakSet();
export function nameOffer(team, redraw) {
  const me = team.member(team.me.mid);
  if (!team.can('admin') || out(team) || !team.admin.named || team.allows('edit') !== true || !me || me.name || !me.email || offerShut.has(team)) return null;
  try { if (localStorage.getItem(NAME_KEY) === team.tid) return null; } catch { /* blocked storage: for this visit only */ }
  // (the button is gone once it is answered: the focus goes to the page's title)
  const gone = () => { redraw(); setTimeout(() => { const t = document.querySelector('.org-head h1'); if (t) t.focus({ preventScroll: true }); }, 0); };
  return h('section', { class: 'card org-card', 'data-name-offer': '', 'aria-label': 'Your name' },
    h('p', null, 'Your team sees your email address, because you have not added your name.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', 'data-fk': 'org-name-add', onclick: () => nameSheet(team, team.me.mid, gone) }, 'Add your name'),
      h('button', { class: 'btn ghost', type: 'button', 'data-fk': 'org-name-later', onclick: () => { try { localStorage.setItem(NAME_KEY, team.tid); } catch { /* blocked storage */ } offerShut.add(team); gone(); } }, 'Not now')));
}

// `before`: awaited before anything is sent (inviteSheet()); it throws to stop that.
async function resend(team, F, m, after, before = () => {}) {
  await before();
  let r;
  try { r = await team.admin.resend(m.mid); } catch (e) {
    if (e && e.code === 'mail-cap') throw said(e.retry && e.retry < TIMES.day / 2 ? `This invitation was emailed a short time ago. It can be sent again in ${Math.max(1, Math.ceil(e.retry / 60000))} minutes. Or tell ${m.email} to open ${JOIN_AT} and sign in with that address.` : `This invitation can’t be emailed again today. Tell ${m.email} to open ${JOIN_AT} and sign in with that address.`);
    throw e;
  }
  if (r.mail === 'full') { F.say(`This person has too many invitations waiting. Send them the link instead.`); offerLink(team, F, m, after, before); return; }
  toast(`The invitation was emailed to ${m.email} again.`);
  F.say(`The invitation was emailed to ${m.email} again.${Number.isFinite(r.left) ? ` It can be sent ${plural(r.left, 'more time')}.` : ''}`);
}
// The address holds too many invitations (`full`): this one goes by a link instead. The invitation without a link is
// cancelled and made again with one, with the same pages.
function offerLink(team, F, m, after, before = () => {}) {
  F.step('Send them the link instead',
    h('p', null, `${m.email} has too many invitations waiting, so this one was not emailed. Send them the link instead: Vdex cancels this invitation and makes one with a join link, with the same pages.`),
    h('div', { class: 'actions' }, act(F, 'Make a join link instead', async () => {
      await before();
      await team.admin.uninvite(m.mid);
      const r = await team.admin.invite({ email: m.email, name: m.name, pages: m.pages, link: true, mail: false, ...(ROLE_WORD[m.role] ? { role: m.role, chat: !!m.chat, days: 7 } : {}) });
      after(); showLink(team, F, { email: m.email, name: m.name }, r.link);
    }, 'btn primary', { team, email: m.email, name: m.name }), closeBtn(F, 'Not now')));
}
function showLink(team, F, p, link) {
  const box = h('input', { id: 'org-link', type: 'text', readOnly: true, value: link || '', spellcheck: false });
  F.step('The join link',
    h('p', null, `Send this link to ${p.name || p.email} yourself, by a way you trust: a message to their phone, or by hand. They are added at once when they open it and sign in with ${p.email}.`),
    field('org-link', 'Join link', box),
    h('p', { class: 'warn' }, 'The link is for one person and works once. Anyone who has it can join as them until it is used, so do not post it where others can see it. Vdex cannot show it again.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => copy(link, 'Link') }, 'Copy the link'),
      navigator.share ? h('button', { class: 'btn ghost', type: 'button', onclick: () => navigator.share({ text: link }).catch(() => {}) }, 'Share') : null,
      closeBtn(F, 'Done')));
  box.addEventListener('focus', () => box.select());
}

/* ------------------------------------------------ inviting ------------------------------------------------ */
const ticks = (chosen, idp) => {
  const boxes = {};
  const els = PAGES.map(p => { const b = h('input', { type: 'checkbox', id: idp + p, checked: chosen.includes(p) }); boxes[p] = b; return h('label', { class: 'check', for: idp + p }, b, h('span', null, PAGE_LABEL[p], p === 'money' ? h('em', null, ' needs Bookings') : null)); });
  // Money needs Bookings (PAGE_NEEDS): ticking Money ticks Bookings; unticking Bookings unticks Money.
  for (const [p, needs] of Object.entries(PAGE_NEEDS)) {
    boxes[p].addEventListener('change', () => { if (boxes[p].checked) for (const n of needs) boxes[n].checked = true; });
    for (const n of needs) boxes[n].addEventListener('change', () => { if (!boxes[n].checked) boxes[p].checked = false; });
  }
  return { el: h('fieldset', { class: 'org-pages' }, h('legend', null, 'Pages they can see'), els), get: () => PAGES.filter(p => boxes[p].checked) };
};
// `before` (B6, the staff list: scim.js): async ({ email, name, pages, role?, days? }, mid) → nothing, asked just
// before each thing this sheet sends, with what it is about to send: the invitation, its email, its link, and the same
// again by another button. `mid`: the invitation that stands for that address already ('' while there is none): it is sent
// again, or cancelled for a link. Throwing (said('…')) stops it there: nothing more is sent, and the words show in the sheet.
export function inviteSheet(team, redraw = () => {}, { before = () => {} } = {}) {
  if (refusedOut(team)) return null;
  css('people');
  const F = flow('Invite someone', { keeps: true });
  const email = h('input', { id: 'org-invite-email', type: 'email', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 254 });
  const name = h('input', { id: 'org-invite-name', type: 'text', autocomplete: 'off', maxLength: LIMITS.nameChars });
  const pages = ticks(DEFAULT_PAGES, 'org-invite-');
  // The role (B2): a freelancer has no page; a guest the pages ticked (never Money) for 7 days, changed after in Role and sharing.
  const role = h('select', { id: 'org-invite-role' }, [['member', 'Member'], ['freelancer', 'Freelancer'], ['guest', 'Guest, for 7 days']].map(([v, t]) => h('option', { value: v }, t)));
  role.addEventListener('change', () => { pages.el.hidden = role.value === 'freelancer'; });
  const read = () => {
    const e = email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { email.focus(); throw said('Type their email address.'); }
    const r = role.value, p = r === 'freelancer' ? [] : pages.get().filter(x => r !== 'guest' || x !== 'money'); if (!p.length && r === 'member') throw said('Tick at least one page.');
    if (r !== 'member' && !team.rolesReady) throw said('Every device in the team must be on the newest Vdex before you can add a freelancer or a guest. Ask your members to open Vdex and let it update, then try again.');
    return { email: e, name: name.value.trim(), pages: p, ...(r !== 'member' ? { role: r, days: 7 } : {}) };
  };
  const ctx = () => { const e = email.value.trim().toLowerCase(), m = team.members().find(x => x.email === e); return { team, email: e, name: m ? m.name || m.email : '' }; };
  // (`act` takes ctx itself, read when a refusal comes, so the words name who was typed.)
  // A refusal of invite/prepare in words of its own; `invited` offers Send again.
  const refused = (e, p) => {
    if (e && e.code === 'invited') {
      const m = team.members().find(x => x.state === 'invited' && (x.mid === (e.body && e.body.mid) || x.email === email.value.trim().toLowerCase()));
      if (m) { F.step('Already invited', h('p', null, say(e, ctx())), h('div', { class: 'actions' }, act(F, 'Send again', () => resend(team, F, m, redraw, () => before(p, m.mid)), 'btn primary', ctx()), h('button', { class: 'btn ghost', type: 'button', onclick: () => memberSheetFrom(F, team, m.mid, redraw) }, 'Open the invitation'), closeBtn(F))); return true; }
    }
    return false;
  };
  const viaEmail = async () => {
    const p = read(); await before(p, '');
    let prep;
    try { prep = await team._.req('invitePrepare', { body: { email: p.email, ...(p.role === 'guest' ? { role: 'guest' } : {}) } }); } catch (e) { if (refused(e, p)) return; throw e; }
    if (!prep.mail) {
      F.step('The email can’t be sent today',
        h('p', null, `Vdex has sent all the invitation emails it can today, so no email will go to ${p.email}.`),
        h('p', null, `You can still make the invitation and tell ${p.email} yourself to open ${JOIN_AT} and sign in with that address. Or make a join link and send it to them.`),
        h('div', { class: 'actions' },
          act(F, 'Make the invitation without an email', async () => { await before(p, ''); const r = await team.admin.invite({ ...p, mail: false }); redraw(); done(p, r); }, 'btn primary', ctx()),
          act(F, 'Make a join link instead', async () => { await before(p, ''); const r = await team.admin.invite({ ...p, link: true, mail: false }); redraw(); showLink(team, F, p, r.link); }, 'btn ghost', ctx()),
          closeBtn(F, 'Cancel')));
      return;
    }
    let r; await before(p, '');
    try { r = await team.admin.invite({ ...p, mail: true }); } catch (e) { if (refused(e, p)) return; throw e; }
    redraw(); done(p, r);
  };
  const viaLink = async () => { const p = read(); await before(p, ''); let r; try { r = await team.admin.invite({ ...p, link: true, mail: false }); } catch (e) { if (refused(e, p)) return; throw e; } redraw(); showLink(team, F, p, r.link); };
  const done = (p, r) => {
    if (r.mail === 'full') { F.step('Invitation made', h('p', null, 'This person has too many invitations waiting. Send them the link instead.'), h('div', { class: 'actions' }, act(F, 'Make a join link instead', async () => { await before(p, r.mid); await team.admin.uninvite(r.mid); const again = await team.admin.invite({ ...p, link: true, mail: false }); redraw(); showLink(team, F, p, again.link); }, 'btn primary', ctx()), closeBtn(F, 'Not now'))); return; }
    const words = r.mail === 'sent' ? `An invitation was emailed to ${p.email}. ${p.name || 'They'} will be added the next time someone in the team has Vdex open, after they sign in.`
      : `The invitation is made, but the email could not be sent today. Tell ${p.email} to open ${JOIN_AT} and sign in with that address.`;
    F.step('Invitation made', h('p', null, words), h('p', { class: 'muted small' }, `It runs ${LIMITS.invitationDays} days. You can send it again or cancel it from Members.`), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
    announce(words);
  };
  F.step('Invite someone',
    field('org-invite-email', 'Their email address', email),
    field('org-invite-name', 'Their name', name, 'Only your team sees it.'),
    field('org-invite-role', 'Role', role, 'A freelancer sees only the bookings they are crewed on; a guest only what you share, read-only. Set it later in Role and sharing.'),
    pages.el,
    h('div', { class: 'org-ways' },
      h('div', { class: 'org-way' }, act(F, 'Email an invitation', viaEmail, 'btn primary', ctx), h('p', { class: 'muted small' }, 'They are added the next time someone in the team has Vdex open.')),
      h('div', { class: 'org-way' }, act(F, 'Make a join link', viaLink, 'btn ghost', ctx), h('p', { class: 'muted small' }, 'They are added at once. Send the link yourself, by a way you trust.'))),
    h('p', { class: 'muted small' }, `An invitation runs ${LIMITS.invitationDays} days and holds a seat while it waits. A join link is for one person and works once.`));
  return F;
}
const memberSheetFrom = (F, team, mid, redraw) => { F.close(); setTimeout(() => memberSheet(team, mid, redraw), 0); };

/* ------------------------------------------------ pages ------------------------------------------------ */
export function pagesSheet(team, mid, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const m = team.member(mid); if (!m) return null;
  const F = flow('Change pages', { keeps: true }), who = m.name || m.email || 'this member', pages = ticks(m.pages, 'org-pages-');
  F.step(`Pages for ${who}`,
    pages.el,
    m.state === 'invited' ? null : h('p', { class: 'muted small' }, `Taking a page away changes its key, so ${who}’s devices cannot read what is written there from then on. What they had is still on their devices.`),
    h('div', { class: 'actions' }, act(F, 'Save', async () => {
      const now = pages.get(); if (!now.length) throw said('Tick at least one page.');
      const lost = m.pages.filter(p => !now.includes(p)), since = team.head().n;
      await team.admin.pages(mid, now);
      after();
      if (lost.length && m.state !== 'invited') {
        F.step('Changing the keys', h('p', { role: 'status' }, `${who} no longer has ${lost.map(p => PAGE_LABEL[p]).join(', ')}. Changing the keys…`));
        const r = await keysChange(team, F, since);
        F.step('Pages changed', h('p', { role: 'status' }, `${who} no longer has ${lost.map(p => PAGE_LABEL[p]).join(', ')}. ${keysSaid(r, who)}`), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
      } else { toast(`${who}’s pages are changed.`); F.close(); }
    }, 'btn primary', { team, name: who }), closeBtn(F, 'Cancel')));
  return F;
}

/* ------------------------------------------------ removing ------------------------------------------------ */
// (B6) On a sheet where an admin stops being one: what follows for the staff list (js/org/scim.js makerNote()), loaded only
// then. The sheet never waits for it; when it cannot be known now, nothing is said.
export function makerSlot(team, mid, o) {
  const el = h('div', { hidden: true });
  if ((team.member(mid) || {}).role === 'admin') import('./scim.js').then(S => S.makerNote(team, mid, o)).then(n => { if (n) el.replaceWith(n); }).catch(() => {});
  return el;
}
export async function removeMember(team, mid, from, redraw = () => {}) {
  if (refusedOut(team)) return;
  const m = team.member(mid); if (!m) return;
  const who = m.name || m.email || 'this member';
  if (from) from.close();
  css('people');
  const F = flow(`Remove ${who}?`, { keeps: true });
  const links = h('div'); let note = null;   // (the client links they made: js/org/clinks-ui.js, loaded only now)
  import('./clinks-ui.js').then(U => { note = U.departNote(team, mid, who); links.replaceWith(note.el); note.say = U.departSaid; }).catch(() => {});
  F.step(`Remove ${who}?`,
    h('p', null, `${who} leaves the team, with every device. Their devices stop syncing; what is already on them stays there, as it was.`),
    h('p', null, `Then the keys of ${who}’s pages are changed, so nothing written from then on can be read with the keys they had. That takes a few seconds, and this screen waits for it.`),
    links, makerSlot(team, mid),
    h('div', { class: 'actions' }, act(F, 'Remove', async () => {
      if (refusedOut(team) || !(await pinOk(`remove ${who} from the team`))) return;
      const since = team.head().n;
      await team.admin.remove(mid);
      const gone = note ? note.say(await note.after()) : '';
      redraw();
      F.step('Changing the keys', h('p', { role: 'status' }, `${who} is removed. Changing the keys…`));
      const r = await keysChange(team, F, since);
      F.step(`${who} is removed`, h('p', { role: 'status' }, `${who} is no longer in the team. ${gone ? gone + ' ' : ''}${keysSaid(r, who)}`), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
      announce(`${who} is no longer in the team.`);
    }, 'btn danger', { team, name: who }), closeBtn(F, 'Keep them')));
}
export async function removeDevice(team, mid, did, after = () => {}) {
  if (refusedOut(team)) return;
  const m = team.member(mid), d = m ? m.devices.find(x => x.did === did) : null;
  const whose = m && m.mid !== team.me.mid ? `${m.name || m.email || 'this member'}’s` : 'your', name = deviceName(d);
  css('people');
  const F = flow('Remove this device?', { keeps: true });
  F.step(`Remove ${name}?`,
    h('p', null, `${name} (${whose} device) stops syncing with the team. What is already on it stays there.`),
    safetyEl(team, did, d && d.safety),
    h('p', null, 'Then the keys of its pages are changed, so nothing written from then on can be read on it. This screen waits for that.'),
    h('div', { class: 'actions' }, act(F, 'Remove it', async () => {
      if (refusedOut(team)) return;
      const since = team.head().n;
      if (team.can('admin') && mid !== team.me.mid) await team.admin.drop(did); else await team.my.drop(did);
      after();
      F.step('Changing the keys', h('p', { role: 'status' }, `${name} is removed. Changing the keys…`));
      const r = await keysChange(team, F, since);
      F.step('Device removed', h('p', { role: 'status' }, `${name} is no longer in the team. ${keysSaid(r, 'it')}`), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
    }, 'btn danger', { team }), closeBtn(F, 'Keep it')));
}

/* ------------------------------------------------ devices ------------------------------------------------ */
// Letting a device in (strict mode, and the admin's own second device, §11.3, §11.4): the codes are compared first.
// The request is no longer there (the invitation cancelled or run out, the person removed or locked out, or answered on another of
// the admin's devices): said, and its notice read.
const REQUEST_GONE = ['not-found', 'forbidden', 'not-invited', 'member', 'expired', 'known-device'];
export function letIn(team, n, after = () => {}) {
  if (refusedOut(team)) return null;
  css('people');
  const name = who(team, n.mid, 'Someone'), adminDev = n.mid === team.me.mid; // (this admin's own new device: B6, a team may have more than one admin)
  const F = flow('Let this device in?', { keeps: true });
  const answer = async fn => {
    try { await fn(); return true; } catch (e) {
      if (!(e && REQUEST_GONE.includes(e.code))) throw e;
      try { await team.seen(n.id); } catch { /* read next time it is drawn */ }
      after();
      F.step('That request is no longer there', h('p', { role: 'status' }, 'That request is no longer there: the invitation was cancelled or ran out, the person was removed or locked out, or the request was answered on another device. Nothing was changed.'), h('div', { class: 'actions' }, closeBtn(F)));
      return false;
    }
  };
  F.step(adminDev ? 'Let your new device in?' : `Let ${name}’s device in?`,
    h('p', null, adminDev ? 'Look at the code on your new device’s screen. Let it in only if it is the same as this one.' : `Ask ${name} to read you the code on their screen. Let them in only if it is the same as this one.`),
    codeEl(n.safety || ''),
    h('p', { class: 'muted small' }, adminDev ? 'Your new device gets the admin’s keys: every page of the team.' : `It gets the keys of ${name}’s pages: ${pageList((team.member(n.mid) || {}).pages)}.`),
    h('div', { class: 'actions' },
      act(F, 'Let in', async () => {
        if (refusedOut(team) || (adminDev && !(await pinOk('let your new device in')))) return;
        if (!(await answer(() => team.admin.admit(n.req)))) return;
        after(); toast(adminDev ? 'Your new device is in.' : `${name}’s device is in.`); F.close();
      }, 'btn primary', { team, name }),
      act(F, 'Refuse', async () => {
        if (refusedOut(team) || !(await answer(() => team.admin.refuse(n.did)))) return;
        after(); toast(`That device was refused. It cannot ask again.`); F.close();
      }, 'btn danger', { team, name }),
      closeBtn(F, 'Not now')),
    h('p', { class: 'muted small' }, 'Refuse shuts this device out for good: it cannot ask again. They can ask from another device.'));
  return F;
}
// The Devices card: this member's own devices with their safety codes, the team's history as this device holds it
// (to compare, §7.6), and for the admin the devices waiting to be let in.
export function devicesCard(team, redraw) {
  const me = team.member(team.me.mid) || { devices: [] }, head = team.head(), acts = !out(team), admin = team.can('admin') && acts;
  tidyJoins(team);
  const waiting = admin ? joinsWaiting(team) : [];
  const mine = me.devices.slice().sort((a, b) => (a.me ? -1 : b.me ? 1 : 0)).map(d => h('li', { class: 'org-device' },
    h('p', null, h('strong', null, deviceName(d)), d.me ? ' (this device)' : ''),
    safetyEl(team, d.did, d.safety),
    acts ? h('div', { class: 'actions' }, d.me ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => renameSheet(team, d, redraw) }, 'Rename') : h('button', { class: 'btn danger small', type: 'button', 'aria-label': `Remove ${deviceName(d)}`, onclick: () => removeDevice(team, team.me.mid, d.did, redraw) }, 'Remove')) : null));
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-devices-h' },
    h('h2', { id: 'org-devices-h' }, 'Devices'),
    waiting.length ? [h('h3', null, 'Waiting to be let in'), h('ul', { class: 'org-list' }, waiting.map(n => h('li', { class: 'org-device' }, h('p', null, noticeWords(team, n)), h('div', { class: 'actions' }, h('button', { class: 'btn primary small', type: 'button', onclick: () => letIn(team, n, redraw) }, 'Let in or refuse')))))] : null,
    h('h3', null, 'Your devices'),
    mine.length ? h('ul', { class: 'org-list' }, mine) : h('p', { class: 'muted' }, 'No devices.'),
    h('p', { class: 'muted small' }, `You can use the team on ${LIMITS.devicesPerMember} devices at most. Another member’s devices are under Members.`),
    h('p', { class: 'small org-head' }, `The team’s history on this device: entry ${head.n}, ${String(head.h || '').slice(0, 8)}. Your admin may ask you to read this out, to compare.`));
}
function renameSheet(team, d, after) {
  if (refusedOut(team)) return;
  css('people');
  const F = flow('Rename this device', { keeps: true }), box = h('input', { id: 'org-device-name', type: 'text', maxLength: LIMITS.labelChars, value: d.label || '' });
  const go = act(F, 'Save', async () => { const v = box.value.trim(); if (!v) throw said('Type a name for this device.'); await team.my.label(v); after(); toast('This device is renamed.'); F.close(); }, 'btn primary', { team });
  onEnter(box, go);
  F.step('Rename this device', field('org-device-name', 'A name for this device', box, 'Everyone in the team sees it, beside its safety code.'), h('div', { class: 'actions' }, go, closeBtn(F, 'Cancel')));
}

/* ------------------------------------------------ strict mode, the recovery key ------------------------------------------------ */
// Approve each device myself (§11.4): turning it off asks for the PIN.
export function strictRow(team, redraw) {
  // (what rests on it, and so locks it: company sign-in while it is on, js/org/sso.js; the staff list while it has a token, js/org/scim.js)
  const on = team.state.admit === 'strict', rests = [team._.company && team._.company.on ? 'company sign-in' : '', team._.staffList ? 'your staff list' : ''].filter(Boolean).join(' and '), held = on && !!rests;
  const box = h('input', { type: 'checkbox', id: 'org-strict', checked: on, disabled: held, 'aria-describedby': 'org-strict-hint' });
  box.addEventListener('change', async () => {
    const want = box.checked; box.disabled = true;
    try {
      if (refusedOut(team)) { box.checked = !want; return; }
      if (!want && !(await pinOk('stop approving each device yourself'))) { box.checked = true; return; }
      await team.admin.settings({ admit: want ? 'strict' : 'auto' });
      toast(want ? 'You now approve each new device yourself.' : 'New devices are let in by any member’s Vdex again.');
      redraw();
    } catch (e) { box.checked = !want; toast(say(e, { team })); } finally { box.disabled = false; }
  });
  return h('div', { class: 'org-setting' }, h('label', { class: 'check', for: 'org-strict' }, box, h('span', null, 'Approve each device myself')),
    h('p', { class: 'muted small', id: 'org-strict-hint' }, held ? `${rests[0].toUpperCase()}${rests.slice(1)} ${rests.includes(' and ') ? 'need' : 'needs'} this. ` : '', on ? 'A new device waits on your Team page until you let it in. Compare its safety code with its owner first: that is what protects the team.' : 'Now any member’s open Vdex lets a new device in, and everyone concerned is told. Turn this on to let each one in yourself.'));
}
// A new recovery key (§6.6): asked for with the PIN, shown once, typed back; only then sent. Until then the old one works.
export async function recoverySheet(team) {
  if (refusedOut(team) || !(await pinOk('make a new recovery key'))) return;
  await Promise.all([css('people'), css('shell')]);
  const F = flow('A new recovery key', { keeps: true });
  F.step('A new recovery key',
    h('p', null, 'A new recovery key replaces the one you have. The old one stops working once you have typed the new one back here.'),
    h('div', { class: 'actions' }, act(F, 'Make a new key', async () => { const d = await team.admin.newRecovery.draft(); showKey(team, F, d.secret); }, 'btn primary', { team }), closeBtn(F, 'Cancel')));
}
function showKey(team, F, secret, confirm = typed => team.admin.newRecovery.confirm(typed), done = null, unsent = 'Nothing has been sent yet: if you close this now, your old key still works.') {
  const groups = secret.split(' ');
  const print = () => { document.body.classList.add('org-print'); const done = () => { document.body.classList.remove('org-print'); removeEventListener('afterprint', done); }; addEventListener('afterprint', done); try { window.print(); } catch { done(); } setTimeout(done, 60e3); };
  F.step('Your new recovery key',
    h('p', null, 'This key is the only way back in if you lose every device you use the team on.'),
    h('div', { class: 'org-key', role: 'group', 'aria-label': 'Recovery key, eight groups of four' }, groups.map((g, i) => h('span', { class: 'org-key-group', 'aria-label': `Group ${i + 1}: ${g.split('').join(' ')}` }, g))),
    h('div', { class: 'actions org-noprint' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(secret, 'Recovery key') }, 'Copy'), h('button', { class: 'btn ghost', type: 'button', onclick: print }, 'Print')),
    h('p', { class: 'warn' }, 'Write it down. Vdex cannot show it again. Without it, losing your devices loses the team’s admin rights for good.'),
    h('p', { class: 'muted small org-noprint' }, unsent),
    h('div', { class: 'actions org-noprint' }, h('button', { class: 'btn primary', type: 'button', onclick: () => typeBack(team, F, secret, confirm, done, unsent) }, 'I have written it down')));
}
function typeBack(team, F, secret, confirm = typed => team.admin.newRecovery.confirm(typed), done = null, unsent = 'Nothing has been sent yet: if you close this now, your old key still works.') {
  const box = h('input', { id: 'org-new-key-back', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 80 });
  const go = act(F, 'Check it', async () => {
    const r = await confirm(box.value);
    if (!r.ok) { box.focus(); throw said(`Group ${r.group} of 8 is not right. Check it against what you wrote down.`); }
    if (done) return done();
    F.step('Your new recovery key is set', h('p', { role: 'status' }, 'Your new recovery key is set. The old one no longer works: you can throw it away.'), h('div', { class: 'actions' }, closeBtn(F, 'Done')));
    announce('Your new recovery key is set.');
  }, 'btn primary', { team });
  onEnter(box, go);
  F.step('Type the new key back',
    h('p', null, 'This checks that what you wrote down is right. Any spacing, and capitals or small letters, will do.'),
    field('org-new-key-back', 'Your new recovery key', box),
    h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => showKey(team, F, secret, confirm, done, unsent) }, 'Show the key again')));
}
// (for js/org/roles-ui.js, B2)
export { ticks, field, closeBtn, keysSaid, showKey };
