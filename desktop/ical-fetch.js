// Outside calendars in the desktop app (js/outside-cal.js): the calendar file behind a link the person pasted (Google's
// secret address, Outlook's, iCloud's, any .ics or webcal:// link), fetched here in the app itself, so it never goes
// through Vdex's server. The page asks through one narrow bridge (preload.js: vdexDesktop.fetchCalendar(url)) and gets
// the text back, or why not; it can ask for nothing else through it.
//  - https only (webcal:// is read as https://), on any host, but never this computer or its local network: not by
//    address (localhost, 127.x, 10.x, 192.168.x, 172.16–31.x, 169.254.x, 100.64–127.x, IPv6 literals), not by a name
//    that is local by its form (one word, .local, .lan, .home.arpa, .internal, .localdomain), and not by any other name
//    that leads there (each name is looked up first, and refused if any of its addresses is one of those); and no
//    user name or password in it. (A name can still be made to lead elsewhere between the look-up and the fetch;
//    what comes back must be a calendar, and nothing of the answer but the calendar reaches the page.)
//  - redirects followed by hand, five at most, each to an https address that passes the same tests;
//  - no cookie and no credentials sent (credentials: 'omit'), nothing cached (cache: 'no-store');
//  - at most 5 MB, read as it arrives; 15 seconds in all; and it must be a calendar (BEGIN:VCALENDAR).
// Nothing is logged or kept. fetchCalendar takes the fetch to use, so the tests can run it without Electron.
'use strict';
const dns = require('dns');
const MAX = 5 * 1024 * 1024;
const LOCAL_NAME = /(?:^|\.)(?:localhost|local|lan|home\.arpa|internal|intranet|localdomain|home|corp)$/;
// An address of this computer or of a local network (or one that is no real address): IPv4, or IPv6 with IPv4 in it.
function localV4(a, b) { return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224; }
function localAddress(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = /(?:^|:)(\d+)\.(\d+)\.\d+\.\d+$/.exec(s);
  if (v4) return localV4(+v4[1], +v4[2]); // also ::ffff:10.0.0.1 and the like
  if (!s.includes(':')) return true; // not an address at all
  if (s === '::' || s === '::1') return true;
  const first = parseInt(s.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true; // fc00::/7, fe80::/10, multicast
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(s)) { const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s), hi = parseInt(m[1], 16); return localV4(hi >> 8, hi & 255); }
  return false;
}
const dnsLookup = host => dns.promises.lookup(host, { all: true, verbatim: true });

function checkUrl(text) {
  let u;
  try { u = new URL(String(text || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { return { error: 'bad-url' }; }
  if (u.protocol !== 'https:') return { error: 'not-https' };
  if (u.username || u.password) return { error: 'bad-url' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.') || LOCAL_NAME.test(host) || host.startsWith('[')) return { error: 'host' };
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (ip && localAddress(host)) return { error: 'host' };
  u.hash = '';
  return { url: u.href };
}

// Whether a name leads to this computer or the local network: any of its addresses does (a name that is an address
// was checked by checkUrl). lookup(host) → [{ address }]; without one (the tests' own fetch) nothing is looked up.
async function leadsHome(lookup, url) {
  if (!lookup) return false;
  const host = new URL(url).hostname.replace(/\.$/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const all = await lookup(host);
  return !Array.isArray(all) || !all.length || all.some(a => localAddress(a && a.address));
}

async function fetchCalendar(fetchFn, text, { timeout = 15e3, lookup = null } = {}) {
  const first = checkUrl(text);
  if (first.error) return { error: first.error };
  const signal = AbortSignal.timeout(timeout);
  try {
    let url = first.url, res;
    if (await leadsHome(lookup, url)) return { error: 'host' };
    for (let hop = 0; ; hop++) {
      res = await fetchFn(url, { method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', signal, headers: { Accept: 'text/calendar, text/plain;q=0.5, */*;q=0.1' } });
      if (res.status < 300 || res.status >= 400) break;
      const to = res.headers.get('location');
      if (!to || hop >= 5) return { error: 'redirect' };
      const next = checkUrl(new URL(to, url).href);
      if (next.error || await leadsHome(lookup, next.url)) return { error: 'redirect-host' };
      url = next.url;
    }
    if (res.status === 404 || res.status === 410) return { error: 'not-found' };
    if (res.status === 401 || res.status === 403) return { error: 'refused' };
    if (!res.ok) return { error: 'upstream', status: res.status };
    if (Number(res.headers.get('content-length')) > MAX) return { error: 'too-big' };
    const parts = []; let n = 0;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > MAX) { try { await reader.cancel(); } catch { /* gone */ } return { error: 'too-big' }; }
        parts.push(Buffer.from(value));
      }
    } else { const b = Buffer.from(await res.arrayBuffer()); n = b.length; if (n > MAX) return { error: 'too-big' }; parts.push(b); }
    const out = unfold(Buffer.concat(parts)).toString('utf8').replace(/^﻿/, '');
    if (!/^\s*BEGIN:VCALENDAR/i.test(out)) return { error: 'not-ical' };
    return { ok: true, text: out };
  } catch (e) {
    return { error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'unreachable' };
  }
}

// Folded lines made whole before the bytes are read as text: a fold (a line break, then a space or a tab) can fall
// inside a letter of more than one byte, which read as text first would turn into two "�" (as in cloudflare/ical.mjs).
function unfold(b) {
  const out = Buffer.alloc(b.length); let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 13 && b[i + 1] === 10 && (b[i + 2] === 32 || b[i + 2] === 9)) { i += 2; continue; }
    if (b[i] === 10 && (b[i + 1] === 32 || b[i + 1] === 9)) { i += 1; continue; }
    out[n++] = b[i];
  }
  return out.subarray(0, n);
}

// The bridge: only the app's own page may ask (fromApp), with a string.
function wireCalendars({ ipcMain, fromApp, fetch, lookup = dnsLookup }) {
  ipcMain.handle('ical:fetch', (e, url) => (fromApp(e) && typeof url === 'string' && url.length <= 4096 ? fetchCalendar(fetch, url, { lookup }) : { error: 'refused' }));
}

module.exports = { checkUrl, fetchCalendar, wireCalendars, unfold, localAddress, MAX };
