// The date and time reader behind Paste a date (js/when-parse.js, Vdex 1.7.8): a table of phrases, read on a fixed day
// (Monday 7 December 2026) with the day first (most of the world) and the month first (en-US), each checked against
// the date, end date, start and finish it must give, and the flags it must raise: ranges, a new year, the order of
// day and month, a weekday that does not go with its date, rough times, the rest of the message, odd input. Runs in
// Node alone: the module is pure (no imports), and the same text runs in the page (spec 182).
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.VDEX_ROOT || path.join(__dirname, '..', '..');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

// [text, expected, dayFirst ('both' when the order cannot matter)]. Expected: date (d), end date (e), start (s),
// finish (f), plus any of: amb (an "Is this … or …?" question), flag (a regexp for a flag), rough, allDay, conf, rest.
// null: nothing is read at all.
const NOW = new Date(2026, 11, 7, 10, 30);
const T = [
  // ---- dates in words ----
  ['15 Dec', { d: '2026-12-15', conf: 'high' }],
  ['Dec 15', { d: '2026-12-15' }],
  ['December 15th', { d: '2026-12-15' }],
  ['15th December', { d: '2026-12-15' }],
  ['the 3rd of January', { d: '2027-01-03' }],
  ['Jan 3rd 2027', { d: '2027-01-03' }],
  ['2 Mar', { d: '2027-03-02' }],
  ['Sept 3', { d: '2027-09-03' }],
  ['sep 3rd', { d: '2027-09-03' }],
  ['Saturday 12th December 2026', { d: '2026-12-12' }],
  ['Weds 9th Dec', { d: '2026-12-09' }],
  ['7 Dec', { d: '2026-12-07' }], // today counts
  ['6 Dec', { d: '2027-12-06' }], // yesterday: next year's
  ['Feb 29', { d: '2028-02-29' }],
  ['4 May', { d: '2027-05-04' }],
  ["15 Dec '27", { d: '2027-12-15' }],
  // ---- numbers ----
  ['15/12', { d: '2026-12-15', conf: 'high', amb: false }, 'both'],
  ['12/15', { d: '2026-12-15', amb: false }, 'both'],
  ['15/12/26', { d: '2026-12-15' }, 'both'],
  ['2026-12-15', { d: '2026-12-15' }, 'both'],
  ['15.12.26', { d: '2026-12-15' }, 'both'],
  ['15-12-2026', { d: '2026-12-15' }, 'both'],
  ['3/4', { d: '2027-04-03', amb: /^Is this 3 April or 4 March\?$/, conf: 'medium' }, true],
  ['3/4', { d: '2027-03-04', amb: /^Is this 4 March or 3 April\?$/ }, false],
  ['6/12/2026', { d: '2026-12-06', amb: /6 December or 12 June/ }, true],
  ['6/12/2026', { d: '2026-06-12', amb: /12 June or 6 December/ }, false],
  ['12/12', { d: '2026-12-12', amb: false }, 'both'],
  // ---- weekdays and words ----
  ['today', { d: '2026-12-07' }],
  ['tomorrow', { d: '2026-12-08' }],
  ['the day after tomorrow at 7', { d: '2026-12-09', s: '07:00' }],
  ['Tuesday', { d: '2026-12-08', conf: 'medium' }],
  ['Monday', { d: '2026-12-07' }],
  ['this Saturday', { d: '2026-12-12' }],
  ['next Friday', { d: '2026-12-18', flag: /next week/ }],
  ['next Monday', { d: '2026-12-14' }],
  ['Tue 15th', { d: '2026-12-15', conf: 'medium' }],
  ['Sun 13th', { d: '2026-12-13' }],
  ['Tue 16th', { d: '2027-02-16' }], // the next 16th that is a Tuesday
  ['on the 15th', { d: '2026-12-15' }],
  ['Tue 16 Dec', { d: '2026-12-16', flag: /16 Dec 2026 is a Wednesday, not a Tuesday/ }],
  // ---- ranges ----
  ['15–17 Dec', { d: '2026-12-15', e: '2026-12-17' }],
  ['15th to 17th December', { d: '2026-12-15', e: '2026-12-17' }],
  ['Dec 15-17', { d: '2026-12-15', e: '2026-12-17' }],
  ['December 15 to 17, 2026', { d: '2026-12-15', e: '2026-12-17' }],
  ['Dec 15 - Jan 2', { d: '2026-12-15', e: '2027-01-02' }],
  ['30 Dec – 2 Jan', { d: '2026-12-30', e: '2027-01-02' }],
  ['Thu 31 Dec 2026 – Fri 1 Jan 2027', { d: '2026-12-31', e: '2027-01-01' }],
  ['15/12 - 17/12', { d: '2026-12-15', e: '2026-12-17' }, 'both'],
  ['Mon 14 – Wed 16 Dec 2026, 08:00–18:00', { d: '2026-12-14', e: '2026-12-16', s: '08:00', f: '18:00' }], // what Copy dates & times writes
  // ---- times ----
  ['9am', { d: '', s: '09:00', f: '', conf: 'low' }],
  ['9', { s: '09:00' }],
  ['09:30', { s: '09:30' }],
  ['9.30am', { s: '09:30' }],
  ['8h30', { s: '08:30' }],
  ['17:00', { s: '17:00' }],
  ['5pm', { s: '17:00' }],
  ['9am-5pm', { s: '09:00', f: '17:00' }],
  ['9 to 5', { s: '09:00', f: '17:00' }],
  ['9-5', { s: '09:00', f: '17:00' }],
  ['from 10 until 4:30', { s: '10:00', f: '16:30' }],
  ['between 2 and 6', { s: '14:00', f: '18:00' }],
  ['1-5pm', { s: '13:00', f: '17:00' }],
  ['10-2pm', { s: '10:00', f: '14:00' }],
  ['6-11pm', { s: '18:00', f: '23:00' }],
  ['noon', { s: '12:00' }],
  ['midday till 6', { s: '12:00', f: '18:00' }],
  ['10pm-2am', { s: '22:00', f: '02:00' }], // overnight: the finish before the start, as the app keeps it
  ['call time 7am, wrap 6pm', { s: '07:00', f: '18:00' }],
  ['@ 8:30', { s: '08:30', rest: '' }],
  ['Friday morning', { d: '2026-12-11', s: '09:00', f: '12:00', rough: true, flag: /guess from “morning”/ }],
  ['afternoon', { s: '13:00', f: '17:00', rough: true }],
  ['tonight', { d: '2026-12-07', s: '18:00', f: '22:00', rough: true }],
  ['evening shoot on Fri', { d: '2026-12-11', s: '18:00', f: '22:00', rough: true }],
  ['Sat 19 Dec all day', { d: '2026-12-19', s: '', f: '', allDay: true }],
  ['half day from 9', { s: '09:00', f: '13:00', rough: false }],
  ['half day', { s: '09:00', f: '13:00', rough: true }],
  ['2026-12-15 9am-5pm', { d: '2026-12-15', s: '09:00', f: '17:00' }],
  ['tmrw 10-4', { d: '2026-12-08', s: '10:00', f: '16:00' }],
  // ---- messages ----
  ['Hi! Are you free Saturday 12th Dec for a wedding, 2pm till 10pm at the Grange? Thanks', { d: '2026-12-12', e: '', s: '14:00', f: '22:00', conf: 'high', rest: 'Hi! Are you free for a wedding, at the Grange? Thanks' }],
  ['Good morning! Can you do Friday?', { d: '2026-12-11', s: '', rough: false }], // a greeting, not a time
  ['Brand film\nFri 18 Dec, 8am-6pm\nAt the studio', { d: '2026-12-18', s: '08:00', f: '18:00', rest: 'Brand film\nAt the studio' }],
  ['😀 Sat 12 Dec 😀 2pm', { d: '2026-12-12', s: '14:00' }],
  ['Shoot on 3rd Jan', { d: '2027-01-03', rest: 'Shoot' }],
  // ---- not dates, and odd input ----
  ['3-4 people', null], ['2-3 cameras', null], ['1st AC needed', null], ['I may 2 things', null], ['sat 2 cameras', null],
  ['asdf', null], ['', null], ['   ', null], ['{}[]()', null], ['99/99', null], ['31/31', null], ['0/5', null], ['32 Dec', null], ['Feb 30', null],
  ['13-14', null],
];

(async () => {
  const { parseWhen, titleLine, deviceDayFirst } = await import(pathToFileURL(path.join(ROOT, 'js', 'when-parse.js')).href);
  let bad = 0, n = 0;
  const check = (text, want, dayFirst) => {
    const r = parseWhen(text, { now: NOW, dayFirst }); n++;
    const why = [];
    if (want === null) { if (r !== null) why.push('expected nothing, got ' + JSON.stringify(r)); }
    else if (!r) why.push('read nothing');
    else {
      const eq = (k, field) => { if (want[k] !== undefined && r[field] !== want[k]) why.push(`${field} ${JSON.stringify(r[field])} ≠ ${JSON.stringify(want[k])}`); };
      eq('d', 'date'); eq('e', 'endDate'); eq('s', 'start'); eq('f', 'end'); eq('conf', 'confidence'); eq('rest', 'rest');
      if (want.e === undefined && want.d !== undefined && r.endDate) why.push('an end date ' + r.endDate);
      if (want.rough !== undefined && r.rough !== want.rough) why.push('rough ' + r.rough);
      if (want.allDay !== undefined && r.allDay !== want.allDay) why.push('allDay ' + r.allDay);
      if (want.amb === false && r.ambiguous) why.push('asked ' + r.ambiguous.question);
      if (want.amb instanceof RegExp && !(r.ambiguous && want.amb.test(r.ambiguous.question))) why.push('question ' + JSON.stringify(r.ambiguous));
      if (want.flag && !r.flags.some(f => want.flag.test(f))) why.push('flags ' + JSON.stringify(r.flags));
    }
    if (why.length) { bad++; console.log(`FAIL “${text.replace(/\n/g, '⏎')}” (${dayFirst ? 'day first' : 'month first'}): ${why.join('; ')}`); }
  };
  for (const [text, want, order = 'day'] of T) {
    if (order === 'both') { check(text, want, true); check(text, want, false); }
    else if (order === false) check(text, want, false);
    else check(text, want, true);
  }
  ok(`the table of ${T.length} phrases reads as it should (${n} readings, both orders where the order cannot matter)`, bad === 0, `${bad} wrong`);
  ok('the table has at least 60 phrases', T.length >= 60, String(T.length));

  // a date with no year in the order the device does not use: the other way round when a number is over 12
  ok('without the question: 13/4 is 13 April even with the month first, 4/13 is 13 April even with the day first', parseWhen('13/4', { now: NOW, dayFirst: false }).date === '2027-04-13' && parseWhen('4/13', { now: NOW, dayFirst: true }).date === '2027-04-13');
  // the result's shape
  const r = parseWhen('Sat 12 Dec 2pm-10pm', { now: NOW });
  ok('a result has every field', ['date', 'endDate', 'start', 'end', 'allDay', 'rough', 'confidence', 'ambiguous', 'flags', 'rest'].every(k => k in r) && Array.isArray(r.flags), JSON.stringify(r));
  ok('no now given: today is the default, and the result is still a date', /^\d{4}-\d\d-\d\d$/.test(parseWhen('tomorrow').date));
  // never throws
  const odd = [null, undefined, 42, {}, [], 'x'.repeat(100000), '\u0000\u0001', '1/1/1/1/1', '9am-'.repeat(500), '-'.repeat(5000), 'Dec Dec Dec 15 15 15', 'İİİ 15 Dec', '\ud800', new Date(), 'next next next Friday'];
  let threw = '';
  for (const x of odd) { try { parseWhen(x, { now: NOW }); parseWhen(x, { now: 'not a date', dayFirst: 'x' }); } catch (e) { threw += String(x).slice(0, 20) + ': ' + e.message + '; '; } }
  ok('odd input never throws (null, numbers, objects, 100 000 characters, broken surrogates, a bad now)', !threw, threw);
  const t0 = Date.now(); for (let i = 0; i < 200; i++) parseWhen('Hi! Are you free Saturday 12th Dec for a wedding, 2pm till 10pm at the Grange? Thanks. ' + 'More words here. '.repeat(20), { now: NOW });
  ok('quick: 200 messages read in well under a second', Date.now() - t0 < 1000, (Date.now() - t0) + ' ms');
  // a title only when it plainly is one
  ok('titleLine: a short first line over more text is the title', titleLine('Harbour Brewing promo\nFri 18 Dec, 8am-6pm') === 'Harbour Brewing promo');
  ok('titleLine: never a greeting, a question, a date, or a single line', ['Hi Sam,\nFri 18 Dec', 'Are you free?\nFri 18 Dec', 'Fri 18 Dec\nat the studio', 'Harbour Brewing promo'].every(t => titleLine(t) === ''));
  ok('deviceDayFirst: en-GB writes the day first, en-US the month', deviceDayFirst('en-GB') === true && deviceDayFirst('en-US') === false);
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
