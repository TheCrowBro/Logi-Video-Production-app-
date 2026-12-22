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
const dateOf = t => new Date(t).toISOString().slice(0, 10);
// An invitation names the admin's verified sign-in address and nothing else about the team: no team name and no
// person's name (the server knows neither). `stop` is the signed link behind "Don't invite this address again".
export function inviteMail({ admin, exp, stop }) {
  const steps = [
    `Open this link on the phone or computer where you want to use Vdex: ${JOIN_LINK}`,
    'In the Vdex app from Google Play, the App Store or the desktop download instead: on the Bookings page tap Add from a link, and paste that link.',
    'Type this address and the 6-digit code Vdex emails you.',
  ];
  return {
    subject: 'You are invited to a team on Vdex',
    text: `${admin} invited you to their team on Vdex.\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nThe invitation runs out on ${dateOf(exp)}.\n\nDon't invite this address again: ${stop}\n`,
    html: `<p>${esc(admin)} invited you to their team on Vdex.</p><ol><li>Open this link on the phone or computer where you want to use Vdex: <a href="${JOIN_LINK}">${JOIN_LINK}</a></li><li>In the Vdex app from Google Play, the App Store or the desktop download instead: on the Bookings page tap <b>Add from a link</b>, and paste that link.</li><li>Type this address and the 6-digit code Vdex emails you.</li></ol><p>The invitation runs out on ${dateOf(exp)}.</p><p><a href="${esc(stop)}">Don't invite this address again</a></p>`,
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
