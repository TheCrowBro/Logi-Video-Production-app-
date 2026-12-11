// POST /ical: an outside calendar (js/outside-cal.js) fetched for Vdex's own page on the website and in the Android app,
// which cannot fetch it itself (Google, Outlook and iCloud answer no other site's page: no CORS). The desktop and iPhone
// apps fetch calendars themselves and never come here.
//
// A fetch on someone else's behalf is what an attacker would like to borrow, so it does as little as it can:
//  - only Vdex's own page asks: a POST, with the site's Origin (or, with none, Sec-Fetch-Site: same-origin, which a
//    browser sets itself and a page cannot); anything else is refused and nothing is fetched;
//  - the calendar's address comes in the body ({ url }), never in the address of the request, so no log of requests
//    ever holds it; nothing here logs it or anything about it, nor keeps the calendar: the answer goes straight back,
//    with Cache-Control: no-store;
//  - only https, on the port https uses, with no user name or password in the address, and only to the calendar
//    services listed in HOSTS (Google, Microsoft, Apple, Yahoo, Fastmail, Proton), matched whole: a name that only
//    starts or ends like one of them is not one of them, and an IP address never is. Any other site gets 'host', which
//    the page explains: the desktop and iPhone apps fetch from anywhere;
//  - a redirect is followed only to another listed https address, three at most; no cookie, no credentials, and no
//    header of the asker's is passed on; the fetch skips Cloudflare's cache (cache: 'no-store'), so no copy of a
//    calendar is kept there under its secret address, and the asker's own body is read up to 4 KB only;
//  - at most 5 MB, read as it arrives and cut off past that; 10 seconds in all; and what comes back must be a calendar
//    (BEGIN:VCALENDAR), or it is refused;
//  - each connection (an IPv4 address, or an IPv6 /64) may ask 30 times a minute and 600 times a day, counted in this
//    copy of the Worker's memory only (nothing is stored).
import { dropRest } from './body.mjs';

const SITE = 'https://vdex.crowmade.app';
export const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT = 10e3, REDIRECTS = 3, PER_MINUTE = 30, PER_DAY = 600;
// Each listed service by its exact host name, or (Apple's numbered servers) an exact pattern of one; for Google, the
// paths its calendar files are published under.
const HOSTS = [
  ['calendar.google.com', /^\/calendar\/ical\//], ['www.google.com', /^\/calendar\/ical\//],
  ['outlook.office365.com'], ['outlook.live.com'], ['outlook.office.com'],
  [/^p\d{1,3}-(?:caldav|calendars)\.icloud\.com$/], ['calendar.icloud.com'],
  ['calendar.yahoo.com'], ['export.calendar.yahoo.com'],
  ['www.fastmail.com'], ['user.fm'],
  ['calendar.proton.me'],
];
// → the https URL to fetch, or the reason it is refused ('bad-url' | 'not-https' | 'host').
export function calendarUrl(text) {
  let u;
  try { u = new URL(String(text || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { return { error: 'bad-url' }; }
  if (u.protocol !== 'https:') return { error: 'not-https' };
  if (u.username || u.password || u.port) return { error: 'host' };
  const host = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || host.endsWith('.')) return { error: 'host' }; // no IPv6 literal, no trailing-dot twin
  const ok = HOSTS.some(([h, path]) => (typeof h === 'string' ? h === host : h.test(host)) && (!path || path.test(u.pathname)));
  if (!ok) return { error: 'host' };
  u.hash = '';
  return { url: u.href };
}

const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const counts = new Map();
function limited(who) {
  const t = Date.now(), minute = Math.floor(t / 60e3), day = Math.floor(t / 864e5);
  if (counts.size > 5000) counts.clear();
  let c = counts.get(who); if (!c || c.day !== day) { c = { day, n: 0, minute, m: 0 }; counts.set(who, c); }
  if (c.minute !== minute) { c.minute = minute; c.m = 0; }
  if (c.n >= PER_DAY || c.m >= PER_MINUTE) return true;
  c.n++; c.m++; return false;
}
const fromSite = request => {
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  return origin != null ? origin === SITE && (site == null || site === 'same-origin') : site === 'same-origin';
};

export async function handleIcal(request, who) {
  if (request.method !== 'POST') return answer(405, { error: 'method' });
  if (!fromSite(request)) return answer(403, { error: 'origin' });
  if (limited(who)) return answer(429, { error: 'busy' });
  // The body is read only up to 4 KB (a link is far shorter): a flood of megabytes is dropped, never held whole.
  let body = null;
  try {
    if (!(Number(request.headers.get('Content-Length')) > 4096) && request.body) {
      const reader = request.body.getReader(), parts = []; let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > 4096) { await dropRest(reader); parts.length = 0; break; }
        parts.push(value);
      }
      if (parts.length) { const b = new Uint8Array(n); let at = 0; for (const p of parts) { b.set(p, at); at += p.byteLength; } body = JSON.parse(new TextDecoder().decode(b)); }
    }
  } catch { body = null; }
  if (!body || typeof body.url !== 'string') return answer(400, { error: 'bad-url' });
  const first = calendarUrl(body.url);
  if (first.error) return answer(400, { error: first.error });
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    let url = first.url, res = null;
    for (let hop = 0; ; hop++) {
      res = await fetch(url, { method: 'GET', redirect: 'manual', cache: 'no-store', signal, headers: { Accept: 'text/calendar, text/plain;q=0.5, */*;q=0.1', 'User-Agent': 'Vdex-calendar-reader' } });
      if (res.status < 300 || res.status >= 400) break;
      const to = res.headers.get('Location');
      try { res.body?.cancel(); } catch { /* nothing to drop */ }
      if (!to || hop >= REDIRECTS) return answer(502, { error: 'redirect' });
      const next = calendarUrl(new URL(to, url).href);
      if (next.error) return answer(502, { error: 'redirect-host' });
      url = next.url;
    }
    if (res.status === 404 || res.status === 410) return answer(404, { error: 'not-found' });
    if (res.status === 401 || res.status === 403) return answer(403, { error: 'refused' });
    if (!res.ok) return answer(502, { error: 'upstream', status: res.status });
    const size = Number(res.headers.get('Content-Length'));
    if (size > MAX_BYTES) { try { res.body?.cancel(); } catch { /* gone */ } return answer(413, { error: 'too-big' }); }
    const parts = []; let n = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > MAX_BYTES) { try { await reader.cancel(); } catch { /* gone */ } return answer(413, { error: 'too-big' }); }
        parts.push(value);
      }
    }
    const bytes = new Uint8Array(n); let at = 0; for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
    const text = new TextDecoder('utf-8').decode(unfold(bytes)).replace(/^﻿/, '');
    if (!/^\s*BEGIN:VCALENDAR/i.test(text)) return answer(422, { error: 'not-ical' });
    return new Response(text, { status: 200, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Referrer-Policy': 'no-referrer' } });
  } catch (e) {
    // Never the address, nor the error's text (which can hold it): only what kind of failure it was.
    return answer(504, { error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'unreachable' });
  }
}

// Folded lines made whole before the bytes are read as text: a calendar folds at 75 bytes, which can fall inside a
// letter of more than one byte (é, ü, 東, an emoji), and read as text first, such a letter would turn into two "�".
// A line break followed by a space or a tab is the fold (RFC 5545 3.1), and taking it out changes nothing else.
export function unfold(b) {
  const out = new Uint8Array(b.length); let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 13 && b[i + 1] === 10 && (b[i + 2] === 32 || b[i + 2] === 9)) { i += 2; continue; }
    if (b[i] === 10 && (b[i + 1] === 32 || b[i + 1] === 9)) { i += 1; continue; }
    out[n++] = b[i];
  }
  return out.subarray(0, n);
}
