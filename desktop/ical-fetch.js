// Outside calendars in the desktop app (js/outside-cal.js): the calendar file behind a link the person pasted (Google's
// secret address, Outlook's, iCloud's, any .ics or webcal:// link), fetched here in the app itself, so it never goes
// through Vdex's server. The page asks through one narrow bridge (preload.js: vdexDesktop.fetchCalendar(url)) and gets
// the text back, or why not; it can ask for nothing else through it.
//  - https only (webcal:// is read as https://), on any host, but never this computer or its local network by address
//    (localhost, 127.x, 10.x, 192.168.x, 172.16–31.x, 169.254.x, IPv6 literals), and no user name or password in it;
//  - redirects followed by hand, five at most, each to an https address that passes the same test;
//  - no cookie and no credentials sent (credentials: 'omit'), nothing cached (cache: 'no-store');
//  - at most 5 MB, read as it arrives; 15 seconds in all; and it must be a calendar (BEGIN:VCALENDAR).
// Nothing is logged or kept. fetchCalendar takes the fetch to use, so the tests can run it without Electron.
'use strict';
const MAX = 5 * 1024 * 1024;

function checkUrl(text) {
  let u;
  try { u = new URL(String(text || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { return { error: 'bad-url' }; }
  if (u.protocol !== 'https:') return { error: 'not-https' };
  if (u.username || u.password) return { error: 'bad-url' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.startsWith('[')) return { error: 'host' };
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (ip) {
    const [a, b] = [+ip[1], +ip[2]];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return { error: 'host' };
  }
  u.hash = '';
  return { url: u.href };
}

async function fetchCalendar(fetchFn, text, { timeout = 15e3 } = {}) {
  const first = checkUrl(text);
  if (first.error) return { error: first.error };
  const signal = AbortSignal.timeout(timeout);
  try {
    let url = first.url, res;
    for (let hop = 0; ; hop++) {
      res = await fetchFn(url, { method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', signal, headers: { Accept: 'text/calendar, text/plain;q=0.5, */*;q=0.1' } });
      if (res.status < 300 || res.status >= 400) break;
      const to = res.headers.get('location');
      if (!to || hop >= 5) return { error: 'redirect' };
      const next = checkUrl(new URL(to, url).href);
      if (next.error) return { error: 'redirect-host' };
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
function wireCalendars({ ipcMain, fromApp, fetch }) {
  ipcMain.handle('ical:fetch', (e, url) => (fromApp(e) && typeof url === 'string' && url.length <= 4096 ? fetchCalendar(fetch, url) : { error: 'refused' }));
}

module.exports = { checkUrl, fetchCalendar, wireCalendars, unfold, MAX };
