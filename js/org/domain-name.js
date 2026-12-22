// Vdex for Organisations: a company's email domain as the team proves it (B6, B1; docs/organisations-design.md §12.11).
// Pure, and the same on the server (cloudflare/org/domains.mjs) and on the screen (js/org/domains.js), so both agree on
// what a domain is: lowercase, an international name in its ASCII form (xn--…), at least two labels, no port, path or
// trailing dot. A domain stands for itself alone, never for the names under it.
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
// What a person typed (`Acme.com`, `@acme.com`, `bücher.example`), as the domain it names, or '' when it names none. The room left
// (237) is for the record's own name before it, `_vdex-challenge.`, within DNS's 253.
export function cleanDomain(text) {
  const t = String(text === undefined || text === null ? '' : text).trim().replace(/^@/, '').replace(/\.$/, '');
  if (!t || t.length > 253 || /[\s/\\?#@:%[\]<>^|*_,;"'()]/.test(t)) return '';
  let host; try { host = new URL('https://' + t).hostname; } catch { return ''; }
  const labels = host.split('.');
  if (host.length > 237 || labels.length < 2 || !labels.every(l => LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) return '';
  return host;
}
// The part of an address after its last @, as a domain ('' when it is none).
export const domainOf = email => { const e = String(email || ''), at = e.lastIndexOf('@'); return at > 0 ? cleanDomain(e.slice(at + 1)) : ''; };
// The DNS record that proves a domain: its name and its exact text.
export const recordName = domain => '_vdex-challenge.' + domain;
export const recordText = tok => 'vdex-org=' + tok;
