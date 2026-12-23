// Vdex for Organisations, the server: email (docs/organisations-design.md §10.9). Sent through Resend from
// ORG_MAIL_FROM (the `teams` mailbox at vdex.crowmade.app unless the owner sets another). Every email is plain: fixed
// words, links to https://vdex.crowmade.app/… only, and nothing a user typed (SEC-11). The one thing that is not this
// file's own words is an address the server itself verified: the admin's sign-in address in an invitation.
//
// Here: the sender, and the words of the three emails track S1 sends (a code, an invitation, the new-device notice).
// The notices about trials, payments and deadlines are S2's (notices.mjs); they go out through send() and the team's
// queue like these. The day's shares are the Meter's (meter.mjs); the queue is the Team's (team.mjs).
import { LIMITS } from '../../js/org/proto.js';
import { conf } from './secrets.mjs';

export const SITE = 'https://vdex.crowmade.app';
export const JOIN_LINK = SITE + '/index.html#team=join';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fromOf = env => String(conf(env, 'ORG_MAIL_FROM') || '').trim() || 'Vdex <teams@vdex.crowmade.app>';

// One email, once. `key` makes a second send of the same queued email a no-op at Resend. true when it was handed over.
export async function send(env, { to, subject, text, html, key, headers }) {
  const apiKey = conf(env, 'RESEND_API_KEY'); if (!apiKey) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify({ from: fromOf(env), to: [to], ...(conf(env, 'REPLY_TO') ? { reply_to: conf(env, 'REPLY_TO') } : {}), subject, text, html, ...(headers ? { headers } : {}) }),
  }).catch(() => null);
  if (res && (res.ok || res.status === 409)) return true; // 409: this email was sent already
  console.error('org mail resend-' + (res ? res.status : 'unreachable')); // never the address, never the words
  return false;
}

const WHAT = { start: 'start a team on Vdex', join: 'sign in to your team on Vdex', recover: 'sign in to your team on Vdex', forget: 'confirm a deletion in Vdex' };
export function codeMail(code, purpose) {
  // A first company sign-in (B6: sso.mjs): the code links the person's company account to their place in the team, so
  // whoever gives it away gives that place away; the words say so.
  if (purpose === 'link') {
    const what = 'Type this code in Vdex to link your company account to your place in the team.', life = `Type it within ${LIMITS.codeMinutes} minutes of signing in with your company. If you did not just sign in to Vdex with your company, do not give this code to anyone, and tell your admin.`;
    return { subject: `Your Vdex code: ${code}`, text: `${code}\n\n${what} ${life}\n`, html: `<p style="font:28px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;font-weight:700">${code}</p><p>${what} ${life}</p>` };
  }
  const what = WHAT[purpose] || WHAT.join, life = `It works for ${LIMITS.codeMinutes} minutes. If you did not ask for it, ignore this email: nobody can do anything without this code.`;
  return {
    subject: `${code} is your Vdex code`,
    text: `Your code to ${what} is ${code}\n\n${life}\n`,
    html: `<p>Your code to ${what} is</p><p style="font:28px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;font-weight:700">${code}</p><p>${life}</p>`,
  };
}
// To one of a company domain's own mailboxes (B6: domains.mjs): the code that proves the team controls the domain. The
// domain is a plain domain name the server checked; no name of a person or a team is in it.
export function domainMail(code, domain) {
  const what = `A team on Vdex asked to use ${domain} for its company sign-in. To prove that your company controls ${domain}, type this code in Vdex:`;
  const life = `It works for ${LIMITS.codeMinutes} minutes. If nobody at your company asked for it, ignore this email and pass the code to no one: without it nothing changes.`;
  return {
    subject: `${code} proves ${domain} on Vdex`,
    text: `${what} ${code}\n\n${life}\n`,
    html: `<p>${esc(what)}</p><p style="font:28px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;font-weight:700">${code}</p><p>${esc(life)}</p>`,
  };
}
// To the primary admin, about the team's company sign-in (B6: ssosetup.mjs). `provider`: the setup's kind; `domains`: the
// team's proven domains, plain names the server checked; `why`: for sso-failing, `client-refused` or `unreachable`;
// `only`: company sign-in only is on, so the staff have no emailed code to fall back on; `ends`: for saml-ends (saml.mjs),
// when the company's own certificate runs out, and `lapsed`, without Enterprise: 'link' (what is at the saved metadata address can
// still be read again) or 'none' (no new one can be put in). No name of a team or a person, nothing an admin typed.
export const SSO_MAILS = ['sso-on', 'sso-off', 'sso-failing', 'saml-ends'];
const dayOf = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const PROVIDER = { okta: 'Okta', entra: 'Microsoft Entra ID', google: 'Google Workspace' };
const listed = names => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);
export function ssoMail(kind, { provider, domains, why, only, ends, lapsed } = {}) {
  if (!SSO_MAILS.includes(kind)) return null;
  const known = Object.prototype.hasOwnProperty.call(PROVIDER, provider) ? PROVIDER[provider] : '', own = known || 'Your company\u2019s sign-in service', at = Array.isArray(domains) && domains.length ? `people at ${listed(domains)}` : 'your team';
  const meanwhile = only ? 'Until then staff cannot sign in once their session ends. You can, with an emailed code, and you can turn Company sign-in only off.' : 'Until then people can sign in with an emailed code.';
  const [subject, words] = kind === 'sso-on' ? ['Company sign-in is on for your team', `${known || 'Company'} sign-in was turned on for ${at}. Nobody was signed out. If no admin of your team did this, open Vdex, Team page, and turn it off.`]
    : kind === 'sso-off' ? ['Company sign-in is off for your team', `${at[0].toUpperCase() + at.slice(1)} ${domains && domains.length ? 'sign' : 'signs'} in with emailed codes again. Nobody was signed out.`]
      : kind === 'saml-ends' ? [`Your company\u2019s sign-in certificate runs out on ${dayOf(ends)}`, `When it does, people may not be able to sign in to Vdex with your company. ${lapsed === 'none' ? 'A new one can be put in only with Enterprise: open Vdex and go to Team, Team settings, Subscription.' : `Open Vdex and go to Team, Company sign-in, ${lapsed ? 'Read the link again' : 'New certificate'}. Whoever looks after your company\u2019s sign-in can make the new one.`}`]
      : ['Your company sign-in has stopped working', why === 'unreachable' ? `Vdex cannot reach ${known || 'your company\u2019s sign-in service'}. ${meanwhile}`
        : provider === 'google' ? `Google no longer accepts Vdex. This is for us to put right: there is nothing to change in your team. ${meanwhile}` // (Google's client is Vdex's own)
          : `${own} no longer accepts Vdex\u2019s client secret. It may have run out. Put in a new one: Team page, Company sign-in. ${meanwhile}`];
  return { subject, text: words + '\n', html: `<p>${esc(words)}</p>` };
}
// To the primary admin, about the staff list the company's provider keeps (B6: scimtell.mjs). `held`, `told`: how many people
// it says have left, locked out and not, whom no admin has dealt with. How many alone: an email is not encrypted.
export const SCIM_MAILS = ['scim-left', 'scim-token'];
export function scimNoticeMail(kind, { provider, held = 0, told = 0 } = {}) {
  if (!SCIM_MAILS.includes(kind)) return null;
  const known = provider === 'okta' || provider === 'entra' ? PROVIDER[provider] : '', n = (k, one, more) => (k === 1 ? `1 person ${one}` : `${k} people ${more}`), old = 'If you do not see Staff list there, update Vdex first.';
  const lines = kind === 'scim-token' ? ['The token was switched off, because the admin who made it is no longer an admin.', `Until there is a new one, ${known || 'your provider'} cannot tell Vdex who has left: remove them yourself. To make one, open Vdex, Team page, Staff list. ${old}`]
    : [...(told ? [`${n(told, 'is', 'are')} NOT locked out and ${told === 1 ? 'needs' : 'need'} you: ${known || 'your provider'} says they have left.`] : []), ...(held ? [`${n(held, 'has', 'have')} left, ${known || 'your provider'} says, and Vdex has locked them out. An admin needs to finish removing them.`] : []), `Open Vdex, Team page, Staff list. ${old}`];
  return { subject: kind === 'scim-token' ? `${known || 'Your provider'} can no longer reach Vdex` : 'Someone needs removing from your team on Vdex', text: lines.join('\n\n') + '\n', html: lines.map(l => `<p>${esc(l)}</p>`).join('') };
}
// In place of a code, to somebody whose team takes its company's sign-in alone (B6: auth.mjs sendCode). One fixed text: no
// name of a team, and no link that signs anyone in.
export function ssoOnlyMail() {
  const first = 'Your team on Vdex now signs in with your company\u2019s sign-in, so Vdex has not sent a code.', steps = ['Open Vdex and type this email address.', 'Choose Sign in with your company.'];
  const old = 'If you do not see that button, your Vdex is out of date. On a phone or in a web browser, close Vdex and open it again. In the desktop app, open Settings and choose Updates.';
  const last = 'If your company\u2019s sign-in does not work, ask an admin of your team. If you did not ask for this, there is nothing to do.';
  return { subject: 'Sign in to Vdex with your company', text: `${first}\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n${old}\n\n${last}\n`, html: `<p>${first}</p><ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol><p>${old}</p><p>${last}</p>` };
}
// In place of a code, to somebody the company's staff list has locked out (B6: auth.mjs sendCode), who has just asked for
// one. One fixed text, as above; the way back in is an admin's to open.
export function heldMail() {
  const lines = ['Your company has stopped your access to your team on Vdex, so Vdex has not sent a code.', 'Ask an admin of your team: only they can let you back in. Then ask Vdex for a code again.', 'If you did not ask for this, there is nothing to do.'];
  return { subject: 'Your access to your team on Vdex', text: lines.join('\n\n') + '\n', html: lines.map(l => `<p>${l}</p>`).join('') };
}
const dateOf = t => new Date(t).toISOString().slice(0, 10);
// An invitation names the admin's verified sign-in address and nothing else about the team: no team name and no
// person's name (the server knows neither). `stop` is the signed link behind "Don't invite this address again".
// `company`: whoever has that address there signs in with their company alone (B6).
export function inviteMail({ admin, exp, stop, company = false }) {
  const last = company ? 'Type this address and choose Sign in with your company. The first time, Vdex also emails you a 6-digit code.' : 'Type this address and the 6-digit code Vdex emails you.';
  const steps = [
    `Open this link on the phone or computer where you want to use Vdex: ${JOIN_LINK}`,
    'In the Vdex app from Google Play, the App Store or the desktop download instead: on the Bookings page tap Add from a link, and paste that link.',
    last,
  ];
  return {
    subject: 'You are invited to a team on Vdex',
    text: `${admin} invited you to their team on Vdex.\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nThe invitation runs out on ${dateOf(exp)}.\n\nDon't invite this address again: ${stop}\n`,
    html: `<p>${esc(admin)} invited you to their team on Vdex.</p><ol><li>Open this link on the phone or computer where you want to use Vdex: <a href="${JOIN_LINK}">${JOIN_LINK}</a></li><li>In the Vdex app from Google Play, the App Store or the desktop download instead: on the Bookings page tap <b>Add from a link</b>, and paste that link.</li><li>${last}</li></ol><p>The invitation runs out on ${dateOf(exp)}.</p><p><a href="${esc(stop)}">Don't invite this address again</a></p>`,
  };
}
const KIND = { web: 'a web browser', play: 'the Android app', ios: 'the iPhone or iPad app', desktop: 'the desktop app' };
// To the member whose address a new device joined under (§11.3). No name, no team name: the server has neither.
export function deviceMail({ kind }) {
  const where = KIND[kind] || 'a new device';
  const body = `A new device joined your team on Vdex with this address: ${where}. If this was you, there is nothing to do. If it was not, open Vdex on a device where you are in the team and remove it under Team, My devices, or tell your admin.`;
  return { subject: 'A new device joined your team on Vdex', text: body + '\n', html: `<p>${esc(body)}</p>` };
}
// The plain page behind "Don't invite this address again" (GET shows one button and changes nothing, because mail
// scanners open links; POST is the button).
export function plainPage(status, title, body) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{margin:0;font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}main{max-width:640px;margin:0 auto;padding:40px 16px}h1{font-size:1.5rem;line-height:1.2}button{font:inherit;font-weight:700;padding:10px 18px;border-radius:10px;border:1px solid;cursor:pointer;min-height:44px}</style></head><body><main>${body}</main></body></html>`, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" },
  });
}
// Where a person's browser lands when a company sign-in cannot be told which device it is for (B6): the only page of it
// that the server draws itself. Everything else goes back to Vdex. It is also where somebody ends who started from an icon
// for Vdex in their company's own list of apps (SAML), which Vdex does not take.
export const ssoPage = status => plainPage(status, 'Sign-in not finished', '<h1>Open Vdex to sign in</h1><p>This sign-in has expired or was not started by Vdex. Company sign-in starts in Vdex, not from your company\'s list of apps. Open Vdex, type your work address and choose Sign in with your company. You can close this page.</p><p><a href="' + SITE + '/">Open Vdex</a></p>');
