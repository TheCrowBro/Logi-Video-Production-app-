// A date and times read out of text someone sent: "Are you free Saturday 12th Dec for a wedding, 2pm till 10pm?" gives
// { date: '2026-12-12', start: '14:00', end: '22:00' }. Used by Paste a date (js/paste-date.js) and by text shared into
// Vdex (js/share-in.js). A pure function: no imports, no network, nothing kept; English only. It never throws: text it
// cannot read gives null.
//
//   parseWhen(text, { now, dayFirst }) → null when neither a date nor a time is found, else
//   { date, endDate, start, end,   'YYYY-MM-DD' (endDate '' for one day), 'HH:MM' or '' (end before start: overnight)
//     allDay, rough,               "all day"; a time read from a word ("morning") rather than a clock time
//     confidence,                  'high' (a month named, or a date only one way round), 'medium' (a weekday, a day of
//                                  the month alone, "next Friday", a day and month that could be either way), 'low' (a
//                                  time and no date)
//     ambiguous,                   null, or { question: 'Is this 3 April or 4 March?' } for 3/4: parse again with
//                                  dayFirst the other way to read it the other way
//     flags,                       notes worth showing ("16 Dec 2026 is a Wednesday, not a Tuesday: …")
//     rest }                       the text without the date and times (for the booking's notes)
//   now: a Date (default: now); dayFirst: 3/4 is 3 April (default true; Paste a date passes the device's order).
// A date with no year is the next such date from today, today included.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const WD = '(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const YEAR = "(?:,?\\s*(\\d{4}|'\\d{2}))?";
const END = '(?![a-z0-9])';
const DASH = "\\s*(?:-|to|till|til|'til|until|thru|through)\\s*";
const WDP = `(?:${WD},?\\s+)?`; // an optional weekday before a date
const R = s => new RegExp(s, 'g');
// Each finds one date (or a range in one piece); the earliest in the text wins, the longest where two start together.
const PATTERNS = [
  ['iso', R(`\\b${WDP}(\\d{4})-(\\d{1,2})-(\\d{1,2})${END}`)],
  ['dd-mon', R(`\\b${WDP}(?:the\\s+)?${DAY}${DASH}${WDP}(?:the\\s+)?${DAY}(?:\\s+of)?\\s+${MON}${YEAR}${END}`)],
  ['mon-dd', R(`\\b${WDP}${MON}\\s+(?:the\\s+)?${DAY}${DASH}(?:the\\s+)?${DAY}${YEAR}${END}`)],
  ['d-mon', R(`\\b${WDP}(?:the\\s+)?${DAY}(?:\\s+of)?\\s+${MON}${YEAR}${END}`)],
  ['mon-d', R(`\\b${WDP}${MON}\\s+(?:the\\s+)?${DAY}${YEAR}${END}`)],
  ['num', R(`\\b${WDP}(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![0-9/])`)],
  ['numy', R(`\\b${WDP}(\\d{1,2})[.-](\\d{1,2})[.-](\\d{4}|\\d{2})${END}`)],
  ['wd-d', R(`\\b${WD},?\\s+(?:the\\s+)?${DAY}${END}`)],
  ['the-d', R(`\\b(?:the\\s+)?(\\d{1,2})(st|nd|rd|th)${END}`)],
  ['rel', R(`\\b(the\\s+day\\s+after\\s+tomorrow|today|tonight|tomorrow|tmrw|tmw)${END}`)],
  ['wd', R(`\\b(?:(next|this|coming|on)\\s+)?${WD}${END}`)],
];

const TIME = "(noon|midday|midnight|(\\d{1,2})(?:[:.h](\\d{2}))?(?:\\s*(am|pm|a\\.m\\.?|p\\.m\\.?))?(?:\\s*o'?clock|\\s*hrs?)?)";
const TIME_RANGE = R(`(?:\\b(from|between)\\s+)?\\b${TIME}\\s*(?:-|to|till|til|'til|until|thru|through|and)\\s*${TIME}${END}`);
const TIME_ONE = R(`(?:(\\bat|\\bfrom|\\bstarts?\\s+at|\\bcall\\s+time(?:\\s+is)?|\\bcall\\s+at|@)\\s*)?\\b${TIME}${END}`);
// a finish said apart from the start ("call 7am, wrap 6pm")
const TIME_END = R(`(?:\\b(?:wrap(?:ping)?|finish(?:ing)?|end(?:ing)?|done)(?:\\s+(?:at|by|around|about))?)\\s*\\b${TIME}${END}`);
const ROUGH = R("\\b(?:(good\\s+)?(morning|afternoon|evening)|(tonight)|(all[\\s-]day|full[\\s-]day)|(half[\\s-]day))\\b");

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mk = (y, m, d) => { const x = new Date(y, m - 1, d); return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? x : null; };
const monthOf = w => MONTHS[String(w || '').slice(0, 3)] || 0;
const wdOf = w => (w ? WEEKDAYS[String(w).slice(0, 3)] : undefined);
const yearOf = y => { if (!y) return 0; const n = Number(String(y).replace("'", '')); return n < 100 ? 2000 + n : n; };
const longDate = d => `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// A day and month with no year: the next one from today (today included). Feb 29 looks ahead to the next leap year.
function nextOf(m, d, today) {
  for (let y = today.getFullYear(); y < today.getFullYear() + 9; y++) { const x = mk(y, m, d); if (x && x >= today) return x; }
  return null;
}
// A day of the month alone ("the 15th", "Tue 15th"): the next date with that day (and that weekday, when one is given).
function nextDay(d, wd, today) {
  let first = null;
  for (let i = 0; i < 36; i++) {
    const t = new Date(today.getFullYear(), today.getMonth() + i, 1), x = mk(t.getFullYear(), t.getMonth() + 1, d);
    if (!x || x < today) continue;
    if (!first) first = x;
    if (wd === undefined || x.getDay() === wd) return { date: x, matched: true };
    if (i > 14) break;
  }
  return first ? { date: first, matched: wd === undefined } : null;
}

// Every date the patterns find, as { at, len, kind, m }.
function dateCandidates(s) {
  const out = [];
  for (const [kind, re] of PATTERNS) {
    re.lastIndex = 0; let m;
    while ((m = re.exec(s))) { out.push({ at: m.index, len: m[0].length, kind, m }); if (m[0].length === 0) re.lastIndex++; }
  }
  return out.sort((a, b) => a.at - b.at || b.len - a.len);
}

// One candidate made into dates: { from: {y,m,d}|Date, to, wd, wd2, sure, mid } (y 0 = no year given).
function readCandidate(c, s, original, today, dayFirst) {
  const g = c.m;
  switch (c.kind) {
    case 'iso': return { parts: [{ y: +g[2], m: +g[3], d: +g[4] }], wd: wdOf(g[1]), sure: true };
    case 'dd-mon': { const m = monthOf(g[5]), y = yearOf(g[6]); return mayOK(g[5], c, original) && { parts: [{ y, m: +g[2] > +g[4] ? m - 1 : m, d: +g[2], under: true }, { y, m, d: +g[4] }], wd: wdOf(g[1]), wd2: wdOf(g[3]), sure: true, range: true }; }
    case 'mon-dd': { const m = monthOf(g[2]), y = yearOf(g[5]); return mayOK(g[2], c, original) && { parts: [{ y, m, d: +g[3] }, { y, m: +g[4] < +g[3] ? m + 1 : m, d: +g[4] }], wd: wdOf(g[1]), sure: true, range: true }; }
    case 'd-mon': return mayOK(g[3], c, original) && { parts: [{ y: yearOf(g[4]), m: monthOf(g[3]), d: +g[2] }], wd: wdOf(g[1]), sure: true };
    case 'mon-d': return mayOK(g[2], c, original) && { parts: [{ y: yearOf(g[4]), m: monthOf(g[2]), d: +g[3] }], wd: wdOf(g[1]), sure: true };
    case 'num': case 'numy': {
      const a = +g[2], b = +g[3], y = yearOf(g[4]);
      if (!a || !b || (a > 12 && b > 12) || a > 31 || b > 31) return null;
      // Which way round: a number over 12 can only be the day; otherwise the device's order, and the question.
      let dm = dayFirst, sure = true;
      if (a > 12) dm = true; else if (b > 12) dm = false; else if (a !== b) sure = false;
      return { parts: [dm ? { y, m: b, d: a } : { y, m: a, d: b }], wd: wdOf(g[1]), sure, swap: !sure ? (dm ? { y, m: a, d: b } : { y, m: b, d: a }) : null, numeric: true };
    }
    // "Sat 12th", "Saturday 12", "Sat 12": never "sat 2 cameras" (a lower-case sat or sun with a bare number is a word)
    case 'wd-d': return g[1].replace('.', '').length < 6 && !/(st|nd|rd|th)$/.test(g[0]) && original[c.at] !== original[c.at].toUpperCase() ? null : { day: +g[2], wd: wdOf(g[1]) };
    case 'the-d': {
      // "the 15th", "on 15th", or 15th at the end of a phrase; never "1st AC" or "2nd unit"
      if (+g[1] < 1 || +g[1] > 31) return null;
      const ok = /^the/.test(g[0]) || /\bon\s+$/.test(s.slice(Math.max(0, c.at - 4), c.at)) || s.trim() === g[0] || !/^\s+[a-z]/.test(s.slice(c.at + c.len));
      return ok ? { day: +g[1] } : null;
    }
    case 'rel': { const w = g[1]; const n = /after/.test(w) ? 2 : /^to(day|night)/.test(w) ? 0 : 1; return { date: plusDays(today, n), sure: true, tonight: w === 'tonight' }; }
    case 'wd': {
      const q = g[1], w = g[2], target = wdOf(w);
      // "sun", "sat", "wed" alone are often other words: a weekday on its own is a full name, or follows next/this/on.
      if (!q && w.replace('.', '').length < 6) return null;
      const ahead = (target - today.getDay() + 7) % 7; let d = plusDays(today, ahead), note = '';
      // "next Friday": the one in next week (Monday to Sunday) when this week's is still to come, and said so.
      if (q === 'next' && ahead <= (7 - today.getDay()) % 7) { d = plusDays(d, 7); note = `“Next ${DAY_NAMES[target]}” read as ${DAY_NAMES[target].slice(0, 3)} ${longDate(d)}, the one in next week`; }
      return { date: d, weekdayOnly: true, note };
    }
  }
  return null;
}
// "may" is a word as well as a month: as a month it is written May (or is followed by a year), never "may 5 people".
const mayOK = (w, c, original) => { if (!/^may$/.test(w)) return true; const i = c.m[0].indexOf('may'); return i >= 0 && original[c.at + i] === 'M'; };

function resolveParts(r, today) {
  // A range: the year comes from whichever end has one; an end before its start is in the next year (Dec 15 – Jan 2).
  const fix = p => ({ ...p, m: p.m < 1 ? p.m + 12 : p.m > 12 ? p.m - 12 : p.m, y: p.y && (p.m < 1 ? p.y - 1 : p.m > 12 ? p.y + 1 : p.y) });
  const ps = r.parts.map(fix);
  if (ps.length === 1) { const p = ps[0]; const d = p.y ? mk(p.y, p.m, p.d) : nextOf(p.m, p.d, today); return d && [d]; }
  let [a, b] = ps;
  let da, db;
  // the start's month wrapped back from January (30 Dec – 2 Jan) belongs to the year before the end's
  if (r.parts[0].m < 1 && b.y) a = { ...a, y: b.y - 1 };
  if (b.y && !a.y) { da = mk(b.y, a.m, a.d); db = mk(b.y, b.m, b.d); if (da && db && da > db) da = mk(b.y - 1, a.m, a.d); }
  else if (a.y && !b.y) { da = mk(a.y, a.m, a.d); db = mk(a.y, b.m, b.d); if (da && db && db < da) db = mk(a.y + 1, b.m, b.d); }
  else if (a.y && b.y) { da = mk(a.y, a.m, a.d); db = mk(b.y, b.m, b.d); }
  else {
    // neither has a year: the range is the next one from today that has not ended
    db = nextOf(b.m, b.d, today); if (!db) return null;
    da = mk(db.getFullYear(), a.m, a.d); if (da && da > db) da = mk(db.getFullYear() - 1, a.m, a.d);
  }
  return da && db && db >= da ? [da, db] : null;
}

// One clock time: [minutes from midnight, how sure ('m' a meridiem or a word, 'c' a colon time, 'b' a bare number), lead zero]
function clock(g, i) {
  const word = g[i], hh = g[i + 1], mm = g[i + 2], mer = g[i + 3];
  if (!word) return null;
  if (/^(noon|midday)$/.test(word)) return { min: 720, kind: 'm' };
  if (word === 'midnight') return { min: 0, kind: 'm', midnight: true };
  let h = Number(hh), m = mm ? Number(mm) : 0;
  if (!Number.isFinite(h) || m > 59) return null;
  if (mer) { if (h < 1 || h > 12) return null; const pm = mer[0] === 'p'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; return { min: h * 60 + m, kind: 'm' }; }
  if (h > 24 || (h === 24 && m)) return null;
  if (h === 24) h = 0;
  const lead = /^0/.test(hh) || h > 12 || h === 0;
  return { min: h * 60 + m, kind: mm || /o'?clock|hr/.test(word) ? 'c' : 'b', lead };
}
const hhmm = n => `${pad(Math.floor(((n % 1440) + 1440) % 1440 / 60))}:${pad(((n % 1440) + 1440) % 1440 % 60)}`;
// A bare start with no am or pm: 7 to 12 is the morning or noon, 1 to 6 the afternoon (a shoot at 3 is not at 3 am).
const guessStart = t => (t.kind !== 'm' && !t.lead && t.min >= 60 && t.min < 420 ? t.min + 720 : t.min);
// A finish with no am or pm that would come before the start: the same hour in the afternoon or evening.
const guessEnd = (t, start) => (t.kind !== 'm' && !t.lead && t.min <= start && t.min < 720 && t.min + 720 > start ? t.min + 720 : t.min);

function readTimes(s) {
  // a range first (9am-5pm, 9 to 5, from 10 until 4:30), then a single time
  TIME_RANGE.lastIndex = 0; let m;
  while ((m = TIME_RANGE.exec(s))) {
    const a = clock(m, 2), b = clock(m, 6);
    if (!a || !b) continue;
    const bareBoth = a.kind === 'b' && b.kind === 'b', word = /\b(to|till|til|until|thru|through|and)\b/.test(m[0]);
    // 3-4 people is not a time: two bare numbers are hours only up to 12, and not before a count of something.
    if (bareBoth && !m[1] && !word && (a.min > 720 || b.min > 720 || a.min === 0 || b.min === 0)) continue;
    if (/\band\b/.test(m[0]) && m[1] !== 'between') continue;
    if (bareBoth && /^\s*(?:[a-z]+\s+)?(people|persons?|guests?|crew|hours?|hrs|days?|nights?|mins?|minutes|weeks?|months?|x|%|cameras?|cams?|shots?|scenes?|pages?|videos?|films?|edits?|reels?|takes?|units?|kits?|lights?|mics?)\b/.test(s.slice(m.index + m[0].length))) continue;
    let start, end;
    if (a.kind !== 'm' && b.kind === 'm' && !a.lead) start = a.min + 720 <= b.min && a.min < 720 ? a.min + 720 : a.min; // 1-5pm
    else start = a.kind === 'm' ? a.min : guessStart(a);
    end = b.kind === 'm' ? b.min : guessEnd(b, start);
    return { start: hhmm(start), end: hhmm(end), at: m.index, len: m[0].length };
  }
  TIME_ONE.lastIndex = 0;
  const whole = s.trim();
  while ((m = TIME_ONE.exec(s))) {
    const t = clock(m, 2); if (!t) continue;
    const intro = !!m[1];
    // a bare number is a time only after at/from (or as the whole text)
    if (t.kind === 'b' && !intro && whole !== m[0].trim()) continue;
    const start = t.kind === 'm' ? t.min : intro || whole === m[0].trim() ? guessStart(t) : t.min;
    TIME_END.lastIndex = m.index + m[0].length; const e = TIME_END.exec(s), f = e && clock(e, 1);
    if (f) return { start: hhmm(start), end: hhmm(f.kind === 'm' ? f.min : guessEnd(f, start)), at: m.index, len: m[0].length, at2: e.index, len2: e[0].length };
    return { start: hhmm(start), end: '', at: m.index, len: m[0].length };
  }
  return null;
}

// Characters for matching: lower case, one for one (so a match's place is its place in the text), dashes as '-'.
const flatten = text => [...String(text)].map(ch => { const l = ch.toLowerCase(); return l.length === 1 ? l : ch; }).join('').replace(/[‐-―−]/g, '-').replace(/[   ]/g, ' ').replace(/[‘’]/g, "'");

export function parseWhen(text, { now = new Date(), dayFirst = true } = {}) {
  try { return parse(String(text == null ? '' : text).slice(0, 5000), now instanceof Date && !isNaN(now) ? now : new Date(), dayFirst !== false); } catch { return null; }
}

function parse(text, now, dayFirst) {
  if (!text.trim()) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let s = flatten(text);
  // flatten() keeps every character in its place, except a few that become two: then the places are not trusted
  if (s.length !== text.length) s = s.slice(0, text.length).padEnd(text.length);
  const flags = [], cut = [];
  let date = null, endDate = null, confidence = 'high', ambiguous = null, tonight = false;

  // ---- the date ----
  const cands = dateCandidates(s);
  let chosen = null, read = null, dates = null;
  for (const c of cands) {
    const r = readCandidate(c, s, text, today, dayFirst); if (!r) continue;
    let ds = null;
    if (r.parts) ds = resolveParts(r, today);
    else if (r.date) ds = [r.date];
    else if (r.day) { const n = nextDay(r.day, r.wd, today); if (n) { ds = [n.date]; if (!n.matched) r.wdMiss = true; } }
    if (!ds) continue;
    // a weekday on its own followed straight away by a date ("Saturday, 12th Dec"): the date, checked against the weekday
    if (r.weekdayOnly) {
      const nx = cands.find(o => o.at > c.at + c.len - 1 && /^[\s,(]*$/.test(s.slice(c.at + c.len, o.at)) && o.kind !== 'wd' && o.kind !== 'rel');
      if (nx) { const r2 = readCandidate(nx, s, text, today, dayFirst); const d2 = r2 && (r2.parts ? resolveParts(r2, today) : r2.day ? [nextDay(r2.day, wdOf(c.m[2]), today)?.date].filter(Boolean) : null); if (d2 && d2.length) { r2.wd = r2.wd ?? wdOf(c.m[2]); chosen = { ...nx, at: c.at, len: nx.at + nx.len - c.at }; read = r2; dates = d2; break; } }
    }
    chosen = c; read = r; dates = ds; break;
  }
  if (chosen) {
    cut.push([chosen.at, chosen.at + chosen.len]);
    date = dates[0]; endDate = dates[1] || null;
    // another date straight after, joined by to/till/–: a range (Dec 15 - Jan 2, 30 Nov to 2 Dec 2026)
    if (!endDate && read.parts && read.parts.length === 1) {
      const after = s.slice(chosen.at + chosen.len), j = new RegExp(`^${DASH}`).exec(after);
      if (j) {
        const at = chosen.at + chosen.len + j[0].length, nx = dateCandidates(s).find(o => o.at === at && ['iso', 'd-mon', 'mon-d', 'num', 'numy'].includes(o.kind));
        const r2 = nx && readCandidate(nx, s, text, today, dayFirst);
        if (r2 && r2.parts) {
          const both = resolveParts({ parts: [read.parts[0], r2.parts[0]] }, today);
          if (both) { date = both[0]; endDate = both[1]; cut.push([chosen.at + chosen.len, nx.at + nx.len]); if (r2.swap && !read.swap) read.swap = r2.swap; read.sure = read.sure && r2.sure !== false; }
        }
      }
    }
    if (read.tonight) tonight = true;
    if (read.note) flags.push(read.note);
    if (read.weekdayOnly || read.day) confidence = 'medium';
    if (read.numeric && !read.sure) {
      confidence = 'medium';
      const other = read.swap, o = other && (other.y ? mk(other.y, other.m, other.d) : nextOf(other.m, other.d, today));
      if (o) ambiguous = { question: `Is this ${date.getDate()} ${MONTH_NAMES[date.getMonth()]} or ${o.getDate()} ${MONTH_NAMES[o.getMonth()]}?` };
    }
    // a weekday that does not go with the date: the date is trusted, and the mismatch said
    const wd = read.wd;
    if (wd !== undefined && wd !== date.getDay() && !read.weekdayOnly) flags.push(`${longDate(date)} is a ${DAY_NAMES[date.getDay()]}, not a ${DAY_NAMES[wd]}: Vdex went by the date`);
    if (read.wd2 !== undefined && endDate && read.wd2 !== endDate.getDay()) flags.push(`${longDate(endDate)} is a ${DAY_NAMES[endDate.getDay()]}, not a ${DAY_NAMES[read.wd2]}: Vdex went by the date`);
    if (endDate && +endDate === +date) endDate = null;
    if (endDate && (endDate - date) / 864e5 > 366) { endDate = null; flags.push('That range is over a year long: only its first day was used'); }
  }

  // ---- the times, in the text with the dates blanked out ----
  let masked = s; for (const [a, b] of cut) masked = masked.slice(0, a) + ' '.repeat(b - a) + masked.slice(b);
  let start = '', end = '', rough = false, allDay = false;
  const t = readTimes(masked);
  if (t) { start = t.start; end = t.end; cut.push([t.at, t.at + t.len]); if (t.len2) cut.push([t.at2, t.at2 + t.len2]); }
  ROUGH.lastIndex = 0; let w, half = false, part = '';
  while ((w = ROUGH.exec(masked))) {
    if (w[1]) continue; // "good morning" is a greeting
    if (w[4]) { allDay = true; cut.push([w.index, w.index + w[0].length]); }
    else if (w[5]) { half = true; cut.push([w.index, w.index + w[0].length]); }
    else if (!part) { part = w[2] || 'evening'; if (w[3]) tonight = true; cut.push([w.index, w.index + w[0].length]); }
  }
  if (tonight && !part) part = 'evening';
  if (allDay && !t) { start = ''; end = ''; }
  else if (half) {
    if (start && !end) { const [hh, mm] = start.split(':').map(Number); end = hhmm(hh * 60 + mm + 240); }
    else if (!start) { [start, end] = part === 'afternoon' ? ['13:00', '17:00'] : part === 'evening' ? ['18:00', '22:00'] : ['09:00', '13:00']; rough = true; }
  } else if (part && !start) {
    [start, end] = { morning: ['09:00', '12:00'], afternoon: ['13:00', '17:00'], evening: ['18:00', '22:00'] }[part]; rough = true;
  }
  if (!date && !start && !allDay) return null;
  if (!date) confidence = 'low';
  if (rough) flags.push(`The times are a guess from “${half ? 'half day' : part}”: check them`);

  return { date: date ? iso(date) : '', endDate: endDate ? iso(endDate) : '', start, end, allDay: allDay && !start, rough, confidence, ambiguous, flags, rest: restOf(text, cut) };
}

// The text without what was read from it, and without the little words left hanging (on, at, from).
function restOf(text, cut) {
  const spans = cut.filter(Boolean).sort((a, b) => a[0] - b[0]);
  let out = '', i = 0;
  for (const [a, b] of spans) { if (a < i) { i = Math.max(i, b); continue; } out += text.slice(i, a) + '\u0000'; i = b; }
  out += text.slice(i);
  return out
    .replace(/(?:\b(?:on|at|from|between|for|starting|starts?|the|of)|@)\s*\u0000/gi, '\u0000')
    .replace(/\u0000(?:[ \t]*[,–—-]?[ \t]*\u0000)+/g, '\u0000')
    .replace(/[ \t]*\u0000[ \t]*/g, ' ')
    .split('\n').map(l => l.replace(/[ \t]+/g, ' ').replace(/ ([,.!?;:])/g, '$1').replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '').replace(/\(\s*\)/g, '').trim()).filter(l => /[\p{L}\p{N}]/u.test(l)).join('\n');
}

// The first line of the text as a booking's title, only when it plainly is one: a short line of its own, over more
// text, with no date or time in it, not a greeting and not a question.
export function titleLine(text) {
  try {
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return '';
    const l = lines[0];
    if (l.length < 3 || l.length > 60 || /[?!:]$|^(hi|hello|hey|dear|morning|afternoon|evening|thanks|thank you|re:|fw:|fwd:)\b/i.test(l)) return '';
    if (parseWhen(l)) return '';
    return l.replace(/[.,;]+$/, '');
  } catch { return ''; }
}

// The device's order of day and month (en-US: the month first), from how it writes a known date.
export function deviceDayFirst(locale) {
  try { const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(2026, 11, 25)); const d = parts.findIndex(p => p.type === 'day'), m = parts.findIndex(p => p.type === 'month'); return d < 0 || m < 0 ? true : d < m; } catch { return true; }
}
