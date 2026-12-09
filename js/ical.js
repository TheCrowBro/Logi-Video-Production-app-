// The iCalendar reader for outside calendars (js/outside-cal.js): a calendar file (.ics) as Google, Outlook, iCloud and
// the rest publish it, read into plain events. Pure and self-contained: it imports nothing, touches no page, and never
// throws (a line it cannot read is skipped, a file it cannot read gives no events). Fetched only when a calendar is
// read, never at start-up.
//
//   readIcs(text, { from, to, max }) → { name, vdex, events: [{ uid, title, allDay, s, e, loc, desc, free }], skipped }
//     allDay events: s and e are dates ('2027-01-12'), e exclusive (the day after the last). Timed: s and e are
//     milliseconds since 1970 (UTC). Only events that touch the window [from, to] (ms; default 60 days ago to 400 days
//     ahead) are returned, at most `max` (20,000). vdex: the file is Vdex's own feed ("Vdex bookings"); events Vdex
//     itself wrote anywhere (its UIDs, its event links, its "Vdex booking …" line) are left out and counted in skipped.
//
// What it reads: VEVENT with SUMMARY, DTSTART, DTEND or DURATION, LOCATION, DESCRIPTION, UID, URL, STATUS (CANCELLED
// is left out) and TRANSP (TRANSPARENT: shown as free); dates (VALUE=DATE), UTC times (Z), times in a zone (TZID: an
// IANA name, read with the browser's own zone data; a Windows name as Outlook writes it, through a table; else the
// file's VTIMEZONE), and floating times (this device's clock); RRULE (FREQ DAILY, WEEKLY, MONTHLY, YEARLY with
// INTERVAL, COUNT, UNTIL, BYDAY with or without a number (2MO, -1FR), BYMONTHDAY, BYMONTH, BYSETPOS, WKST), RDATE,
// EXDATE and RECURRENCE-ID (a changed or cancelled single instance). A repeat is worked out on the clock of its own
// zone, so a weekly 09:00 meeting in Los Angeles stays 09:00 there across the change to summer time. VTODO, VJOURNAL,
// VALARM and VFREEBUSY are ignored.

const DAY = 864e5;
// A file is someone else's: what it can make the page do is capped for the whole file. Each step of working out a
// repeat costs 1 (a year's step, scanning its days, more), each look at a zone's clock through Intl 10; once the
// budget is spent the rest of the file is left out (the events read so far stay). A real feed of thousands of events,
// repeats since 2009 included, spends a small part of it; a feed built to freeze the page stops in about a second.
const BUDGET = 1.5e6;
let budget = BUDGET;
const spent = () => budget <= 0;
const WINDOWS_ZONES = {
  'dateline standard time': 'Etc/GMT+12', 'utc-11': 'Etc/GMT+11', 'hawaiian standard time': 'Pacific/Honolulu', 'alaskan standard time': 'America/Anchorage',
  'pacific standard time': 'America/Los_Angeles', 'pacific standard time (mexico)': 'America/Tijuana', 'us mountain standard time': 'America/Phoenix', 'mountain standard time': 'America/Denver',
  'mountain standard time (mexico)': 'America/Mazatlan', 'central standard time': 'America/Chicago', 'central america standard time': 'America/Guatemala', 'central standard time (mexico)': 'America/Mexico_City',
  'canada central standard time': 'America/Regina', 'sa pacific standard time': 'America/Bogota', 'eastern standard time': 'America/New_York', 'us eastern standard time': 'America/Indianapolis',
  'atlantic standard time': 'America/Halifax', 'venezuela standard time': 'America/Caracas', 'sa western standard time': 'America/La_Paz', 'pacific sa standard time': 'America/Santiago',
  'newfoundland standard time': 'America/St_Johns', 'e. south america standard time': 'America/Sao_Paulo', 'argentina standard time': 'America/Buenos_Aires', 'sa eastern standard time': 'America/Cayenne',
  'greenland standard time': 'America/Godthab', 'utc-02': 'Etc/GMT+2', 'azores standard time': 'Atlantic/Azores', 'cape verde standard time': 'Atlantic/Cape_Verde',
  'utc': 'Etc/UTC', 'coordinated universal time': 'Etc/UTC', 'gmt standard time': 'Europe/London', 'greenwich standard time': 'Atlantic/Reykjavik', 'morocco standard time': 'Africa/Casablanca',
  'w. europe standard time': 'Europe/Berlin', 'central europe standard time': 'Europe/Budapest', 'romance standard time': 'Europe/Paris', 'central european standard time': 'Europe/Warsaw',
  'w. central africa standard time': 'Africa/Lagos', 'gtb standard time': 'Europe/Bucharest', 'e. europe standard time': 'Europe/Chisinau', 'fle standard time': 'Europe/Kiev', 'egypt standard time': 'Africa/Cairo',
  'south africa standard time': 'Africa/Johannesburg', 'israel standard time': 'Asia/Jerusalem', 'jordan standard time': 'Asia/Amman', 'turkey standard time': 'Europe/Istanbul',
  'arabic standard time': 'Asia/Baghdad', 'arab standard time': 'Asia/Riyadh', 'russian standard time': 'Europe/Moscow', 'e. africa standard time': 'Africa/Nairobi', 'iran standard time': 'Asia/Tehran',
  'arabian standard time': 'Asia/Dubai', 'azerbaijan standard time': 'Asia/Baku', 'georgian standard time': 'Asia/Tbilisi', 'afghanistan standard time': 'Asia/Kabul', 'pakistan standard time': 'Asia/Karachi',
  'west asia standard time': 'Asia/Tashkent', 'india standard time': 'Asia/Calcutta', 'sri lanka standard time': 'Asia/Colombo', 'nepal standard time': 'Asia/Katmandu',
  'central asia standard time': 'Asia/Almaty', 'bangladesh standard time': 'Asia/Dhaka', 'myanmar standard time': 'Asia/Rangoon', 'se asia standard time': 'Asia/Bangkok',
  'china standard time': 'Asia/Shanghai', 'singapore standard time': 'Asia/Singapore', 'w. australia standard time': 'Australia/Perth', 'taipei standard time': 'Asia/Taipei',
  'tokyo standard time': 'Asia/Tokyo', 'korea standard time': 'Asia/Seoul', 'cen. australia standard time': 'Australia/Adelaide', 'aus central standard time': 'Australia/Darwin',
  'e. australia standard time': 'Australia/Brisbane', 'aus eastern standard time': 'Australia/Sydney', 'tasmania standard time': 'Australia/Hobart', 'west pacific standard time': 'Pacific/Port_Moresby',
  'new zealand standard time': 'Pacific/Auckland', 'fiji standard time': 'Pacific/Fiji', 'tonga standard time': 'Pacific/Tongatapu', 'samoa standard time': 'Pacific/Apia',
};

/* ------------------------------- lines and properties ------------------------------- */
// Folded lines (a line that starts with a space or a tab goes on the one before) made whole; each property as
// { name, params, value }. A parameter value in quotes may hold ; : and , ("TZID=\"(UTC-08:00) Pacific\"").
function lines(text) {
  const raw = String(text).replace(/^﻿/, '').split(/\r\n|\n|\r/), out = [];
  for (const l of raw) { if ((l[0] === ' ' || l[0] === '\t') && out.length) out[out.length - 1] += l.slice(1); else if (l) out.push(l); }
  return out;
}
function prop(line) {
  let i = 0, q = false;
  for (; i < line.length; i++) { const c = line[i]; if (c === '"') q = !q; else if (!q && c === ':') break; }
  if (i >= line.length) return null;
  const head = line.slice(0, i), value = line.slice(i + 1), parts = [];
  let cur = ''; q = false;
  for (const c of head) { if (c === '"') { q = !q; cur += c; } else if (c === ';' && !q) { parts.push(cur); cur = ''; } else cur += c; }
  parts.push(cur);
  const params = {};
  for (const p of parts.slice(1)) { const k = p.indexOf('='); if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ''); }
  return { name: parts[0].toUpperCase(), params, value };
}
export const unescapeText = s => String(s || '').replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

/* ------------------------------- dates and zones ------------------------------- */
// A "wall" time: the date and time as written, with no zone yet: [y, m (1-12), d, hh, mm, ss].
const pad = n => String(n).padStart(2, '0');
const isoOf = w => `${w[0]}-${pad(w[1])}-${pad(w[2])}`;
const wallMs = w => Date.UTC(w[0], w[1] - 1, w[2], w[3] || 0, w[4] || 0, w[5] || 0); // the wall time as if it were UTC
const wallOf = ms => { const d = new Date(ms); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]; };
function readValue(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(v || '').trim());
  if (!m) return null;
  const w = [+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0];
  if (w[1] < 1 || w[1] > 12 || w[2] < 1 || w[2] > 31 || w[3] > 24 || w[4] > 59 || w[5] > 60) return null;
  return { w, date: !m[4], utc: !!m[7] };
}

// IANA zones through Intl: the zone's offset at a moment, and a wall time in the zone as a moment. Offsets are kept by
// the hour, so a big file asks Intl a few hundred times, not tens of thousands.
const fmts = new Map(), offsets = new Map();
function zoneFmt(tz) {
  if (fmts.has(tz)) return fmts.get(tz);
  let f = null;
  try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); } catch { f = null; }
  fmts.set(tz, f); return f;
}
function hourOffset(tz, hour) { // the offset at the start of an hour (cached)
  const key = tz + '|' + hour;
  if (offsets.has(key)) return offsets.get(key);
  const off = rawOffset(tz, hour * 36e5);
  if (offsets.size > 20000) offsets.clear();
  offsets.set(key, off); return off;
}
function rawOffset(tz, ms) {
  budget -= 10;
  const p = {}, at = Math.floor(ms / 6e4) * 6e4;
  for (const x of zoneFmt(tz).formatToParts(new Date(at))) p[x.type] = x.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - at;
}
function offsetAt(tz, ms) { // ms of wall time ahead of UTC
  // By the hour, unless the clocks change within it (Newfoundland and Adelaide change on the half hour): then exactly.
  const hour = Math.floor(ms / 36e5), a = hourOffset(tz, hour);
  return a === hourOffset(tz, hour + 1) ? a : rawOffset(tz, ms);
}
function ianaToUtc(tz, w) {
  const guess = wallMs(w), before = offsetAt(tz, guess - DAY), after = offsetAt(tz, guess + DAY);
  if (before === after) return guess - before;
  const a = guess - before, b = guess - after, okA = offsetAt(tz, a) === before, okB = offsetAt(tz, b) === after;
  // A wall time that comes twice (the hour repeated in autumn) is the first of them (RFC 5545 3.3.5); one that does
  // not exist (the hour skipped in spring) is read with the offset from before the change, so it lands an hour on.
  if (okA && okB) return Math.min(a, b);
  if (okA) return a;
  if (okB) return b;
  return a;
}
// A zone name as files write it → something Intl knows: an IANA name as it is, a Windows name through the table, or an
// IANA name inside a longer one ("/mozilla.org/20050126_1/Europe/London", "(UTC+01:00) Amsterdam, Berlin" is Windows').
// Remembered by name, and only the last 100 letters of a long one are looked at: a zone name a megabyte long would
// otherwise cost the search below that many letters squared, for every time written with it.
const ianaSeen = new Map();
function ianaOf(name) {
  const n = String(name || '').trim();
  if (!n) return null;
  if (ianaSeen.has(n)) return ianaSeen.get(n);
  let got = null;
  if (n.length <= 100 && zoneFmt(n)) got = n;
  else {
    const win = WINDOWS_ZONES[n.toLowerCase()];
    if (win && zoneFmt(win)) got = win;
    else { const m = /([A-Z][A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)\s*$/.exec(n.slice(-100)); if (m && zoneFmt(m[1])) got = m[1]; }
  }
  if (ianaSeen.size > 500) ianaSeen.clear();
  ianaSeen.set(n, got); return got;
}
// A VTIMEZONE, for a zone Intl does not know: its STANDARD and DAYLIGHT parts, each from its DTSTART on, repeating by
// its RRULE (or on its RDATEs). The part that began last before a wall time gives the offset.
const parseOffset = s => { const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(String(s || '').trim()); return m ? (m[1] === '-' ? -1 : 1) * ((+m[2] * 60 + +m[3]) * 60 + (+m[4] || 0)) * 1000 : null; };
function vtzOffset(vtz, w) {
  const t = wallMs(w);
  let best = null, bestAt = -Infinity;
  for (const ob of vtz) {
    if (!ob.start) continue;
    let at = -Infinity;
    if (ob.rule) {
      for (const x of expandWall(ob.start, ob.rule, { stop: t, max: 2000, fromYear: w[0] - 1 })) { const xm = wallMs(x); if (xm <= t && xm > at) at = xm; }
    } else if (wallMs(ob.start) <= t) at = wallMs(ob.start);
    for (const r of ob.rdates) { const rm = wallMs(r); if (rm <= t && rm > at) at = rm; }
    if (at > bestAt) { bestAt = at; best = ob; }
  }
  if (!best) best = vtz.find(o => o.kind === 'STANDARD') || vtz[0];
  if (!best || best.to == null) return 0;
  // in the hour skipped in spring (a wall time that does not exist), the offset from before the change, as for IANA zones
  if (best.from != null && best.to > best.from && t - bestAt < best.to - best.from) return best.from;
  return best.to;
}

/* ------------------------------- repeats ------------------------------- */
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function readRule(v) {
  const r = {};
  for (const part of String(v || '').split(';')) { const k = part.indexOf('='); if (k > 0) r[part.slice(0, k).toUpperCase()] = part.slice(k + 1).toUpperCase(); }
  const freq = r.FREQ;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const nums = s => (s ? s.split(',').map(Number).filter(n => Number.isInteger(n) && n !== 0) : null);
  const byday = r.BYDAY ? r.BYDAY.split(',').map(s => { const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s.trim()); return m ? { n: m[1] ? +m[1] : 0, d: DAYS.indexOf(m[2]) } : null; }).filter(Boolean) : null;
  const until = r.UNTIL ? readValue(r.UNTIL) : null;
  return {
    freq, interval: Math.max(1, Math.min(1000, parseInt(r.INTERVAL, 10) || 1)), count: r.COUNT ? Math.max(0, parseInt(r.COUNT, 10) || 0) : null, until,
    byday: byday && byday.length ? byday : null, bymonthday: nums(r.BYMONTHDAY), bymonth: nums(r.BYMONTH)?.filter(n => n >= 1 && n <= 12) || null,
    // parts it does not read: a repeat with them is shown as its first time only, never on days or hours it is not on
    odd: !!(r.BYWEEKNO || r.BYYEARDAY || r.BYHOUR || r.BYMINUTE || r.BYSECOND || r.RSCALE),
    bysetpos: nums(r.BYSETPOS), wkst: r.WKST && DAYS.includes(r.WKST) ? DAYS.indexOf(r.WKST) : 1,
  };
}
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12
const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const addDaysW = (w, n) => { const x = wallOf(wallMs([w[0], w[1], w[2], 12]) + n * DAY); return [x[0], x[1], x[2], w[3], w[4], w[5]]; };
// The days of a stretch (a month, or a year) that a BYDAY list names: every such weekday, or the nth (from the end when
// negative) of them in the stretch.
function bydayIn(y, months, byday) {
  const days = [];
  for (const m of months) for (let d = 1; d <= daysIn(y, m); d++) days.push([y, m, d]);
  const out = [];
  for (const { n, d } of byday) {
    const all = days.filter(x => dow(x[0], x[1], x[2]) === d);
    if (!n) out.push(...all); else { const x = n > 0 ? all[n - 1] : all[all.length + n]; if (x) out.push(x); }
  }
  return out;
}
// Every start of a repeating event, as wall times on its own clock, in order: the first is DTSTART itself. Stops after
// `stop` (a wall time in ms), after COUNT or UNTIL (untilOk decides, as UNTIL is in UTC), or at `max`. Without a COUNT
// it skips ahead to `fromYear` (or near `from`), so an event repeating since 2009 costs no more than one from last week.
function* expandWall(start, rule, { stop, max = 3000, from = -Infinity, fromYear = null, untilOk = null }) {
  const [y0, m0, d0, hh, mi, ss] = start, st = wallMs(start);
  let n = 0, k = 0, guard = 0;
  const { freq, interval, byday, bymonthday, bymonth, bysetpos } = rule;
  // A COUNT is counted from DTSTART, so a repeat with one can skip ahead only when every period holds exactly one
  // instance (no BY… part, and a day of the month every month or year has): then the periods skipped are the count.
  const uniform = !byday && !bymonthday && !bymonth && !bysetpos && (freq === 'DAILY' || freq === 'WEEKLY' || (freq === 'MONTHLY' && d0 <= 28) || (freq === 'YEARLY' && !(m0 === 2 && d0 === 29)));
  if (rule.count == null || uniform) { // jump close to where the window starts
    const at = fromYear != null ? Date.UTC(fromYear, 0, 1) : from;
    if (at > st) {
      const span = at - st;
      if (freq === 'DAILY') k = Math.max(0, Math.floor(span / DAY / interval) - 1);
      else if (freq === 'WEEKLY') k = Math.max(0, Math.floor(span / (7 * DAY) / interval) - 1);
      else if (freq === 'MONTHLY') k = Math.max(0, Math.floor(span / (31 * DAY) / interval) - 1);
      else k = Math.max(0, Math.floor(span / (365 * DAY) / interval) - 1);
    }
    if (rule.count != null) { n = k; if (n >= rule.count) return; } // DTSTART and one in each period after it, up to k
  }
  if (k === 0) { // DTSTART is always the first instance
    if (untilOk && !untilOk(start)) return;
    yield start.slice(); n++;
    if (rule.count != null && n >= rule.count) return;
  }
  const weekStart = (() => { const back = (dow(y0, m0, d0) - rule.wkst + 7) % 7; return addDaysW(start, -back); })();
  const cost = freq === 'YEARLY' ? 30 : freq === 'MONTHLY' ? 3 : 1; // a year's or a month's step scans its days
  for (; guard < 200000 && n < max; k++) {
    guard++;
    if ((budget -= cost) <= 0) return;
    let cands = [];
    if (freq === 'DAILY') {
      const w = addDaysW(start, k * interval);
      cands = [[w[0], w[1], w[2]]];
    } else if (freq === 'WEEKLY') {
      const ws = addDaysW(weekStart, k * 7 * interval), want = byday ? byday.map(b => b.d) : [dow(y0, m0, d0)];
      for (let i = 0; i < 7; i++) { const w = addDaysW(ws, i); if (want.includes(dow(w[0], w[1], w[2]))) cands.push([w[0], w[1], w[2]]); }
    } else if (freq === 'MONTHLY') {
      const mm = m0 - 1 + k * interval, y = y0 + Math.floor(mm / 12), m = (mm % 12) + 1;
      cands = monthDays(y, [m], byday, bymonthday, d0);
    } else {
      const y = y0 + k * interval;
      const months = bymonth || (bymonthday ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : byday ? null : [m0]); // BYMONTHDAY alone: in every month
      if (!months) cands = bydayIn(y, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], byday); // the nth weekday of the year
      else cands = monthDays(y, months, byday, bymonthday, byday || bymonthday ? null : d0);
    }
    if (bymonth && freq !== 'YEARLY') cands = cands.filter(c => bymonth.includes(c[1]));
    if (freq === 'DAILY' && byday) cands = cands.filter(c => byday.some(b => b.d === dow(c[0], c[1], c[2])));
    if (freq === 'DAILY' && bymonthday) cands = cands.filter(c => bymonthday.some(x => (x > 0 ? x : daysIn(c[0], c[1]) + x + 1) === c[2]));
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    if (bysetpos) { const all = cands; cands = bysetpos.map(p => (p > 0 ? all[p - 1] : all[all.length + p])).filter(Boolean); }
    let past = false;
    for (const c of cands) {
      const w = [c[0], c[1], c[2], hh, mi, ss], t = wallMs(w);
      if (t <= st) continue;
      if (t > stop) { past = true; break; }
      if (untilOk && !untilOk(w)) return;
      yield w; n++;
      if ((rule.count != null && n >= rule.count) || n >= max) return;
    }
    if (past) return;
    // a period wholly past the stop ends it, even when it held no day (a 31st in a short month)
    const periodStart = freq === 'DAILY' ? wallMs(addDaysW(start, k * interval)) : freq === 'WEEKLY' ? wallMs(addDaysW(weekStart, k * 7 * interval)) : freq === 'MONTHLY' ? Date.UTC(y0, m0 - 1 + k * interval, 1) : Date.UTC(y0 + k * interval, 0, 1);
    if (periodStart > stop) return;
  }
}
function monthDays(y, months, byday, bymonthday, day) {
  let out = [];
  if (bymonthday) for (const m of months) for (const x of bymonthday) { const d = x > 0 ? x : daysIn(y, m) + x + 1; if (d >= 1 && d <= daysIn(y, m)) out.push([y, m, d]); }
  if (byday) {
    const bd = [];
    for (const m of months) bd.push(...bydayIn(y, [m], byday));
    out = bymonthday ? out.filter(a => bd.some(b => b[1] === a[1] && b[2] === a[2])) : bd;
  }
  if (!bymonthday && !byday && day) for (const m of months) if (day <= daysIn(y, m)) out.push([y, m, day]); // a 31st repeats only in months that have one
  return out;
}

/* ------------------------------- durations ------------------------------- */
function readDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || '').trim().toUpperCase());
  if (!m || v.trim().length < 3) return null;
  const ms = (((+m[2] || 0) * 7 + (+m[3] || 0)) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return { ms: m[1] === '-' ? -ms : ms, days: (+m[2] || 0) * 7 + (+m[3] || 0), timeOnly: !(+m[4] || +m[5] || +m[6]) };
}

/* ------------------------------- the file ------------------------------- */
const VDEX_UID = /^vdex-.+@vdex\.app$/i, VDEX_URL = /vdex\.crowmade\.app\/\?event=/i, VDEX_LINE = /(^|\n)Vdex booking [A-Za-z0-9_-]+\s*$/;
export function readIcs(text, opts = {}) {
  const out = { name: '', vdex: false, events: [], skipped: 0 };
  budget = BUDGET;
  try { return read(String(text == null ? '' : text), opts, out); } catch { return out; }
}
function read(text, { from = Date.now() - 60 * DAY, to = Date.now() + 400 * DAY, max = 20000 } = {}, out) {
  const zones = new Map(); // TZID → [{ kind, start, rule, rdates, to }]
  const events = [];
  let stack = [], ev = null, tz = null, ob = null, calZone = '';
  for (const line of lines(text)) {
    const p = prop(line); if (!p) continue;
    if (p.name === 'BEGIN') {
      const what = p.value.trim().toUpperCase(); stack.push(what);
      if (what === 'VEVENT' && stack.length === 2) ev = { props: [] };
      else if (what === 'VTIMEZONE') tz = { id: '', obs: [] };
      else if (tz && (what === 'STANDARD' || what === 'DAYLIGHT')) ob = { kind: what, start: null, rule: null, rdates: [], to: null, from: null };
      continue;
    }
    if (p.name === 'END') {
      const what = stack.pop();
      if (what === 'VEVENT' && ev && stack.length === 1) { events.push(ev); ev = null; }
      else if (what === 'VTIMEZONE' && tz) { if (tz.id) zones.set(tz.id, tz.obs); tz = null; }
      else if ((what === 'STANDARD' || what === 'DAYLIGHT') && ob && tz) { tz.obs.push(ob); ob = null; }
      continue;
    }
    const top = stack[stack.length - 1];
    if (top === 'VCALENDAR' && p.name === 'X-WR-CALNAME') out.name = unescapeText(p.value).trim().slice(0, 200);
    else if (top === 'VCALENDAR' && p.name === 'X-WR-TIMEZONE') calZone = p.value.trim();
    else if (ev && top === 'VEVENT') ev.props.push(p);
    else if (ob) {
      if (p.name === 'DTSTART') { const v = readValue(p.value); if (v) ob.start = v.w; }
      else if (p.name === 'TZOFFSETTO') ob.to = parseOffset(p.value);
      else if (p.name === 'TZOFFSETFROM') ob.from = parseOffset(p.value);
      else if (p.name === 'RRULE') ob.rule = readRule(p.value);
      else if (p.name === 'RDATE') for (const x of p.value.split(',')) { const v = readValue(x); if (v) ob.rdates.push(v.w); }
    } else if (tz && top === 'VTIMEZONE' && p.name === 'TZID') tz.id = p.value.trim();
  }
  if (/^vdex bookings$/i.test(out.name)) { out.vdex = true; out.skipped = events.length; return out; }

  // A date or time property → a moment (ms) or, for a date, the date itself. A TZID Intl knows wins; else the file's
  // own VTIMEZONE; else the calendar's own zone (X-WR-TIMEZONE, as Apple and Google read a floating time in a file
  // that names one); else this device's clock (a floating time, as RFC 5545 says).
  const fileZone = ianaOf(calZone);
  const local = w => new Date(w[0], w[1] - 1, w[2], w[3], w[4], w[5]).getTime();
  const when = (p, v = readValue(p.value)) => {
    if (!v) return null;
    if (v.date || (p.params.VALUE || '').toUpperCase() === 'DATE') return { date: isoOf(v.w), w: v.w, allDay: true };
    if (v.utc) return { t: wallMs(v.w), w: v.w, zone: 'UTC' };
    const id = p.params.TZID ? p.params.TZID.trim() : '';
    if (id) {
      const iana = ianaOf(id);
      if (iana) return { t: ianaToUtc(iana, v.w), w: v.w, zone: iana };
      const vtz = zones.get(id);
      if (vtz && vtz.length) return { t: wallMs(v.w) - vtzOffset(vtz, v.w), w: v.w, zone: { vtz } };
    }
    if (fileZone) return { t: ianaToUtc(fileZone, v.w), w: v.w, zone: fileZone };
    return { t: local(v.w), w: v.w, zone: 'local' };
  };
  const toUtc = (zone, w) => (zone === 'UTC' ? wallMs(w) : zone === 'local' ? local(w) : typeof zone === 'string' ? ianaToUtc(zone, w) : wallMs(w) - vtzOffset(zone.vtz, w));

  // Each event's properties, read once; RECURRENCE-ID ones are kept apart, by their UID, as changes to one instance.
  const masters = [], changes = new Map();
  for (const e of events) {
    if (spent()) break;
    try {
      const get = n => e.props.find(p => p.name === n), all = n => e.props.filter(p => p.name === n);
      const uid = (get('UID')?.value || '').trim().slice(0, 300);
      const dtstart = get('DTSTART'); let s = dtstart && when(dtstart); if (!s) continue;
      let en = get('DTEND') && when(get('DTEND'));
      // Outlook can write an all-day event as midnight to midnight in its zone, marked X-MICROSOFT-CDO-ALLDAYEVENT
      // (or MSFT-): it is days, not times, or a viewer in another zone would see it start at 16:00.
      const midnight = w => w && !w[3] && !w[4] && !w[5];
      if (!s.allDay && midnight(s.w) && /^true$/i.test((get('X-MICROSOFT-CDO-ALLDAYEVENT') || get('X-MICROSOFT-MSNCALENDAR-ALLDAYEVENT'))?.value?.trim() || '') && (!en || (!en.allDay && midnight(en.w)))) {
        s = { date: isoOf(s.w), w: s.w.slice(0, 3).concat([0, 0, 0]), allDay: true };
        if (en) en = { date: isoOf(en.w), w: en.w, allDay: true };
      }
      const dur = get('DURATION') && readDuration(get('DURATION').value);
      const desc = unescapeText(get('DESCRIPTION')?.value || '');
      const x = {
        uid, s, en, dur, title: unescapeText(get('SUMMARY')?.value || '').trim().slice(0, 300), loc: unescapeText(get('LOCATION')?.value || '').trim().slice(0, 500), desc: desc.trim().slice(0, 4000),
        cancelled: /^cancelled$/i.test((get('STATUS')?.value || '').trim()), free: /^transparent$/i.test((get('TRANSP')?.value || '').trim()),
        rule: (() => { const r = get('RRULE') ? readRule(get('RRULE').value) : null; return r && !r.odd ? r : null; })(),
        own: VDEX_UID.test(uid) || VDEX_URL.test(get('URL')?.value || '') || VDEX_LINE.test(desc.trim()),
        rdates: all('RDATE').flatMap(p => p.value.split(',').map(v => when(p, readValue(v))).filter(Boolean)),
        exdates: all('EXDATE').flatMap(p => p.value.split(',').map(v => when(p, readValue(v))).filter(Boolean)),
      };
      const rid = get('RECURRENCE-ID');
      if (rid) { const r = when(rid); if (r) { x.rid = r; if (!changes.has(uid)) changes.set(uid, []); changes.get(uid).push(x); } continue; }
      masters.push(x);
    } catch { /* an event it cannot read is left out */ }
  }

  const keyOf = w => (w.allDay ? 'd' + w.date : 't' + w.t);
  const emit = (x, s, title = x.title) => {
    if (out.events.length >= max) return;
    if (x.own) { out.skipped++; return; }
    if (x.cancelled) return;
    let ev;
    if (s.allDay) {
      let end = x.en && x.en.allDay ? x.en.date : null;
      if (x.dur && !end) end = isoOf(addDaysW(s.w, Math.max(1, x.dur.days)));
      if (!end || end <= s.date) end = isoOf(addDaysW(s.w, 1)); // a date alone is that one day
      if (x.en && x.en.allDay && x.rule && s !== x.s) end = isoOf(addDaysW(s.w, Math.max(1, daysBetween(x.s.w, x.en.w)))); // a repeat keeps the length of the first
      ev = { uid: x.uid, title, allDay: true, s: s.date, e: end, loc: x.loc, desc: x.desc, free: x.free };
      if (Date.UTC(...ymdParts(end)) <= from - DAY || Date.UTC(...ymdParts(s.date)) > to) return;
    } else {
      const len = x.en && !x.en.allDay ? x.en.t - x.s.t : x.dur ? x.dur.ms : 0;
      let end = s.t + Math.max(0, len);
      if (x.dur && x.dur.timeOnly && x.dur.days && x.s.zone && typeof x.s.zone === 'string') end = toUtc(s.zone, addDaysW(s.w, x.dur.days)); // P1D: the same time the next day, on the clock
      if (x.en && !x.en.allDay && x.rule && s !== x.s && typeof x.s.zone === 'string' && x.en.zone === x.s.zone) end = toUtc(s.zone, wallOf(wallMs(s.w) + (wallMs(x.en.w) - wallMs(x.s.w)))); // a repeat keeps its clock length across a change of the clocks
      ev = { uid: x.uid, title, allDay: false, s: s.t, e: end, loc: x.loc, desc: x.desc, free: x.free };
      if (end < from || s.t > to) return;
    }
    out.events.push(ev);
  };

  // A changed instance takes what it does not say from its series: its title, and its length when it gives no DTEND
  // or DURATION (else it would shrink to nothing).
  const changeOf = (c, x) => {
    const y = { ...c, own: c.own || x.own, title: c.title || x.title };
    if (!c.en && !c.dur && !c.s.allDay && x.en && !x.en.allDay) y.dur = { ms: Math.max(0, x.en.t - x.s.t), days: 0, timeOnly: false };
    else if (!c.en && !c.dur && x.dur) y.dur = x.dur;
    return y;
  };
  for (const x of masters) {
    if (out.events.length >= max || spent()) break;
    const own = changes.get(x.uid) || [], changed = new Map(own.map(c => [keyOf(c.rid), c]));
    const ex = new Set(x.exdates.map(keyOf));
    const instance = (s, base) => {
      const k = keyOf(s);
      if (ex.has(k) || (!s.allDay && ex.has('d' + isoOf(s.w)))) return; // an EXDATE written as a date takes out that day's instance
      const c = changed.get(k);
      if (c) { changed.delete(k); emit(changeOf(c, x), c.s, c.title || x.title); return; }
      emit(base, s);
    };
    if (!x.rule) { instance(x.s, x); for (const r of x.rdates) { if ((budget -= 1) <= 0) break; instance(r, x); } }
    else {
      // UNTIL is in UTC, or a date: an instance after it is not made.
      const u = x.rule.until, untilOk = !u ? null : u.date || x.s.allDay ? w => isoOf(w) <= isoOf(u.w) : w => toUtc(x.s.zone || 'local', w) <= (u.utc ? wallMs(u.w) : toUtc(x.s.zone || 'local', u.w));
      const len = x.s.allDay ? DAY * Math.max(1, x.en && x.en.allDay ? daysBetween(x.s.w, x.en.w) : x.dur ? x.dur.days : 1) : Math.max(0, x.en && !x.en.allDay ? x.en.t - x.s.t : x.dur ? x.dur.ms : 0);
      const fromWall = from - len - 2 * DAY, stopWall = to + 2 * DAY;
      let n = 0;
      for (const w of expandWall(x.s.w, x.rule, { stop: stopWall, from: fromWall, untilOk, max: 100000 })) {
        if (++n > 5000 || out.events.length >= max) break; // a hard cap on one event's instances in the window
        if (!x.s.allDay && wallMs(w) + len < fromWall) { n--; continue; } // long before the window on any clock: not worth converting
        const s = x.s.allDay ? { date: isoOf(w), w, allDay: true } : { t: toUtc(x.s.zone || 'local', w), w, zone: x.s.zone };
        if (!x.s.allDay && s.t + len < from) { n--; continue; }
        instance(s, x);
      }
      for (const r of x.rdates) { if ((budget -= 1) <= 0) break; instance(r, x); }
    }
    for (const c of changed.values()) emit(changeOf(c, x), c.s, c.title || x.title); // moved into the window from an instance outside it
  }
  // Changes whose series is not in the file (a Google feed can hold an instance alone) stand as events of their own.
  const seen = new Set(masters.map(x => x.uid));
  for (const [uid, list] of changes) if (!seen.has(uid)) for (const c of list) emit(c, c.s);
  out.events.sort((a, b) => (a.allDay ? Date.UTC(...ymdParts(a.s)) : a.s) - (b.allDay ? Date.UTC(...ymdParts(b.s)) : b.s));
  return out;
}
const ymdParts = iso => { const [y, m, d] = iso.split('-').map(Number); return [y, m - 1, d]; };
const daysBetween = (a, b) => Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / DAY);
// For the tests: a wall time in a zone as a moment, and a zone's name as Intl reads it.
export const _test = { ianaToUtc: (tz, w) => ianaToUtc(tz, w), ianaOf, readRule, readDuration };
