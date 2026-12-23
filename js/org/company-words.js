// Vdex for Organisations: what a member is told when signing in with their company did not work (B6; the screens are
// js/org/company.js). It imports those of a stopped access alone, which other screens say too (js/org/where.js). The reasons are the server's: the `why` that comes back in the address
// (cloudflare/org/oidc.mjs WHY, and `off`), or the code of a refused finish. Nothing the provider wrote is ever shown.
//
// ssoSay(why, { email, typed, team, twice, to }) → { text, next, ref, copy } or null for a code this file has no words for:
//   next   the main way on: 'again' | 'fresh' (sign in there anew) | 'other' (another account) | 'code' (an emailed code) |
//          'company' (sign in with the company: no code will do) | 'close'
//   ref    what the person can give their admin, so that a support person has something exact ('' for none; members never read "SAML")
//   copy   an address worth copying
// `email`: the address the company gave, where the server said it. `typed`: the one the person gave, where that is another. `team`: its name, where it is known. `twice`: a sign-in made anew was too old again.
// `to`: the company's own host, where the way there leads through another (SAML, through Vdex's own service: there Vdex cannot ask for
// another account, every sign-in is a new one, and what is wrong with the answer is Vdex's to put right).
// ssoRef(why): `ref` for a reason, as an admin's card shows it beside its own words (js/org/saml-ui.js), so that the two can be matched.
import { STOPPED } from './where.js';

const CHECK = 'Vdex could not check your company’s sign-in. Try again. If it happens again, tell your admin.';
const LATE = 'That sign-in took too long, so it has run out. Try again: it is usually quicker the second time.';
const MIXED = 'The answer did not come from your company’s sign-in, so Vdex has not used it. Try again. If it happens again, tell your admin.';
const NO_TIME = 'Your company’s sign-in did not say when you signed in, so Vdex cannot use it yet. Tell your admin.';
const NO_ADDRESS = 'Your company’s sign-in did not confirm your email address. Tell your admin.';
const ELSEWHERE = 'That account belongs to another company. Use your own company’s account.';
const row = (whys, text, next, told = true) => whys.split(' ').map(w => [w, { text, next, told }]);
export const SSO_WORDS = Object.freeze(Object.fromEntries([
  ...row('denied', 'Your company’s sign-in did not finish: it was cancelled, or your company has not given you Vdex. If you did not cancel it, ask the people who look after your company sign-in.', 'again', false),
  ...row('expired state', LATE, 'again', false),
  ...row('used', 'That sign-in was already used. Start again.', 'again', false),
  ...row('unreachable', 'Your company’s sign-in did not answer. Try again in a few minutes.', 'again', false),
  ...row('provider-error code exchange userinfo token alg kid signature aud azp exp iat sub unknown', CHECK, 'again'),
  // (the setup's own reasons are the admin's to put right, and said on their card)
  ...row('setup issuer provider-kind client tenant personal-tenant hd org discovery-issuer discovery-origin discovery-support', CHECK, 'again'),
  // (…and what is wrong at a SAML provider; `saml-name` comes of an admin's test alone)
  ...row('saml-audience saml-certificate saml-started saml-name', CHECK, 'again'),
  ...row('changed', 'Your team’s company sign-in was changed just now. Try again.', 'again', false),
  ...row('mix-up iss nonce', MIXED, 'again'),
  ...row('client-refused', 'Your company’s sign-in no longer accepts Vdex. Only an admin can put this right: tell them. If you are the team’s primary admin, use an email code to sign in and put it right.', 'close'),
  ...row('auth-time-old', 'Your company signed you in too long ago. Sign in there again to carry on.', 'fresh', false),
  ...row('auth-time-missing auth-time-future', NO_TIME, 'close'),
  ...row('email email-unverified', NO_ADDRESS, 'close'),
  ...row('domain', 'Your company signed you in with an address your team does not use for company sign-in. Use the account with your work address.', 'other'),
  ...row('guest other-company', ELSEWHERE, 'other'),
  ...row('off', 'Your team is not using company sign-in just now. Use an email code.', 'code'),
  // …and a finish's own refusals
  ...row('primary', 'You are your team’s primary admin. To add a new device, use an email code.', 'code', false),
  ...row('sso-relink', 'Your company account has changed since you last signed in, so Vdex has stopped to be safe. Ask an admin to unlink you: Team page, Company sign-in, People.', 'close', false),
  ...row('clock', 'This device’s clock is wrong. Set the date and time to automatic, then try again.', 'again', false),
  ...row('link-expired', 'That took longer than 15 minutes. Sign in with your company again.', 'again', false),
  // …the company has stopped their access: nothing here will do
  ...row('held', STOPPED(), 'close', false),
  // …an emailed code where the team takes the company's sign-in only
  ...row('sso-only', 'Your team now signs in with your company. That code cannot be used.', 'company', false),
  // …and the desktop app's and the iPhone app's own: the person's web browser, and the phone's sign-in window
  ...row('port-taken', 'Vdex can’t open company sign-in because another program on this computer is using the connection Vdex needs. Restart the computer, open Vdex first, and try again.', 'close', false),
  ...row('browser-late', 'That took too long, so the sign-in has run out.', 'again', false),
  ...row('no-window', 'The sign-in window could not be opened. Try again.', 'again', false),
]));
// The company signed in another account than the person meant: which, why it cannot go on, and that they can choose.
const OTHER = {
  'not-invited': e => `${e} is not invited to a team on Vdex yet.`, 'other-team': e => `${e} is already in another team.`,
  'sso-relink': e => `Vdex knows ${e} by a different company account, so it has stopped to be safe.`, primary: e => `${e} is the team’s primary admin, who adds a new device with an email code.`,
  held: e => `The company has stopped the access of ${e}.`,
};
export const ssoRef = why => (/^saml-/.test(why) ? why.replace('saml-', 'answer: ') : why);
export const elseWhere = to => `Vdex can’t switch the account for you. Open ${to}, sign out there, then come back and try again.`;
const FAULT = 'Company sign-in has a fault on Vdex’s side.', OURS = 'setup issuer provider-kind client org discovery-issuer discovery-origin discovery-support token alg kid signature iss aud azp exp iat nonce sub mix-up auth-time-missing auth-time-future'.split(' ');
const ONLY = 'If your team takes company sign-in only, Vdex cannot send you a code: ask your team’s primary admin, who can turn that off.';
function through(why, o) {
  const w = ssoSay(why, { ...o, to: '' }); if (!w) return null;
  if (w.next === 'other') return { ...w, text: `${w.text.replace(/ Use (another account to sign in as|the account with|your own company’s) [^]*$/, '')} ${elseWhere(o.to)}${why === 'not-invited' && o.email ? ` If ${o.email} is the right one, ask your admin to invite exactly that address.` : ''}`, next: 'again' };
  if (why === 'client-refused') return { ...w, text: `${FAULT} We have been told. ${ONLY}`, next: 'again', ref: '' };
  if (OURS.includes(why)) return { ...w, text: `${FAULT} Try again later, or use an email code. ${ONLY}`, next: 'again', ref: ssoRef(why) };
  if (why === 'auth-time-old') return { ...w, text: 'Vdex could not check your company’s sign-in just now. Try again.', next: 'again' };
  if (why === 'unreachable') return { ...w, text: 'Company sign-in did not answer. Try again in a few minutes.' };
  return w;
}
export function ssoSay(why, { email = '', typed = '', team = '', twice = false, to = '' } = {}) {
  if (to) return through(why, { email, typed, team, twice, to });
  if (email && typed && Object.prototype.hasOwnProperty.call(OTHER, why)) return { text: `Your company signed you in as ${email}, not ${typed}. ${OTHER[why](email)} Use another account to sign in as ${typed}${why === 'not-invited' ? `, or ask your admin to invite exactly ${email}` : ''}.`, next: 'other', ref: '', copy: why === 'not-invited' ? email : '' };
  if (why === 'not-invited') return { text: email ? `Your company sign-in worked, but ${email} is not invited to a team on Vdex yet. Ask your admin to invite exactly that address.` : 'Your company sign-in worked, but the address it gave is not invited to a team on Vdex yet. Ask your admin which address they invited.', next: 'close', ref: '', copy: email };
  if (why === 'other-team') return { text: `${email || 'This address'} is already in another team. Leave that team first (Settings → Account), then sign in again.`, next: 'close', ref: '', copy: '' };
  const w = Object.prototype.hasOwnProperty.call(SSO_WORDS, why) ? SSO_WORDS[why] : null;
  if (!w) return null;
  if (why === 'held' && team) return { text: STOPPED(team), next: 'close', ref: '', copy: '' };
  if (why === 'auth-time-old' && twice) return { text: CHECK, next: 'again', ref: why, copy: '' };
  return { text: w.text, next: w.next, ref: w.told ? ssoRef(why) : '', copy: '' };
}
// The code of a first sign-in, said under its box (`sends`: no more for this sign-in; `day`: no more today, whether the person's own or their whole team's).
export const CODE_WORDS = Object.freeze({ code: 'That code is not right. Check the email and type it again.', tries: 'That was too many wrong codes. Send a new one.', sends: 'That was the last code for this sign-in. Check your spam folder, or sign in with your company again.',
  day: 'Vdex cannot send any more of these codes today. Check your spam folder for one already sent, or try again tomorrow.' });
