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
// What the owner pasted on 7 December 2026: a month's schedule, verbatim (spec 182 pastes the same).
const SCHEDULE = `Video Shoots & Production Projects:
Dec 2: [SHOOT] 2261024_WE Mktg_Helping Customers Decide Video
Dec 7: [HOLD for SETUP] 261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt
Dec 8: [SHOOT] 261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt
Dec 9: [CREW CALL] and [SHOOT] 261112_CORP_Future of Work Podcast_San Francisco
Dec 11: [CREW CALL] and [SHOOT] 261004_CORP_Sustainability Video
Dec 14: [CREW CALL] and [SHOOT] 260912_WE Mktg_What Training to Sell - Intro
Dec 16: [CREW CALL] and [SHOOT] 260220R01_WE Mktg_Recertification Explainer
Team & Work Meetings:
Dec 1: Sustainability Location Scout: CX Center
Dec 3: Workday & Magnific
Dec 7 & Dec 14: WEMG Weekly Status Meeting & WEMG Weekly Team Meeting (Dec 7)
Dec 8: C1.ai Launch GCO Webinar
Dec 9: Prod/Post Bi-weekly Meeting & Touring TX Podcast Studio
Dec 16: FY27 Q4 Workday Town Hall
Holiday & Team Events:
Dec 7–12: Giving & Doing Week
Dec 8: WE White Elephant & Cookie Exchange
Dec 9: December Show and Tell
Dec 10: CX Holiday Breakfast & CX Giving & Doing Day in Pleasanton
Dec 14: LX Holiday Cheer
Dec 17: WEMG Winter Wonderland Holiday Party-UPDATED
`;
const T = [
  // ---- dates in words ----
  ['15 Dec', { d: '2026-12-15', conf: 'high' }],
  ['Dec 15', { d: '2026-12-15' }],
  ['December 15th', { d: '2026-12-15' }],
  ['15th December', { d: '2026-12-15' }],
  ['the 3rd of January', { d: '2027-01-03' }],
  ['Jan 3rd 2027', { d: '2027-01-03' }],
  ['2 Mar', { d: '2027-03-02' }],
  ['Sept 3', { d: '2026-09-03', flag: /This date has passed/ }], // three months ago is closer than nine months ahead
  ['sep 3rd', { d: '2026-09-03' }],
  ['Sept 3 2027', { d: '2027-09-03' }],
  ['June 1', { d: '2027-06-01' }], // six months ahead is closer than six months and six days ago
  ['Saturday 12th December 2026', { d: '2026-12-12' }],
  ['Weds 9th Dec', { d: '2026-12-09' }],
  ['7 Dec', { d: '2026-12-07' }], // today counts
  ['6 Dec', { d: '2026-12-06', flag: /^This date has passed$/ }], // yesterday: the closest, and said to have passed
  ['Dec 1', { d: '2026-12-01' }], // a month's schedule pasted on the 7th: its first days are this year's
  ['Jan 5', { d: '2027-01-05' }],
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
  ['Tue 16th', { d: '2026-12-16', flag: /16 Dec 2026 is a Wednesday, not a Tuesday/ }], // no Tuesday the 16th within six weeks: the next 16th, and the slip said (not February's)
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
  // ---- what clients and producers really send (review of 1.7.8): each was read wrong before ----
  ['Can you do the 20th? Call time 6:30, wrap by 6', { d: '2026-12-20', s: '06:30', f: '18:00' }], // not 18:30 to 6 the next morning
  ['Party starts at 8, ends 1am, Saturday', { d: '2026-12-12', s: '20:00', f: '01:00' }],
  ['Quote ref 2612 for 3 hrs on the 16th', { d: '2026-12-16', s: '', f: '' }], // 3 hrs is a length, not 03:00
  ["It's 3-4 hrs, 15 Dec", { d: '2026-12-15', s: '', f: '' }],
  ['£50/hr, 4 hrs min, 19 Dec', { d: '2026-12-19', s: '' }],
  ['10.5 hrs on 18 Dec', { d: '2026-12-18', s: '' }],
  ['Rate £12.50 per hour, Dec 19', { d: '2026-12-19', s: '' }], // a price, not 12:50
  ['Size 10-12 dresses, shoot 18 Dec', { d: '2026-12-18', s: '' }],
  ['20 Dec, 1230-1500', { d: '2026-12-20' }], // 1230 is not the year
  ['Session at 1430 on Weds 16 Dec', { d: '2026-12-16' }], // not Wed 9 Dec
  ['on Fri 18 Dec', { d: '2026-12-18' }],
  ['next Tue 15 Dec', { d: '2026-12-15' }],
  ['Friday 19th or Saturday 20th? Either works for us', { d: '2026-12-19', flag: /19 Dec 2026 is a Saturday, not a Friday/ }], // not Fri 19 Feb
  ["We're at 4 Mar Street, Dec 19 shoot", { d: '2026-12-19', s: '' }], // an address: not 4 March, not 16:00
  ['call me at 7 on 01632 960 123 about the 19th', { d: '2026-12-19', s: '' }], // a phone call, not the shoot
  ['Hey mate, need a shooter Sat/Sun 13-14th, ~£450 a day. Call me on 07700 900123', { d: '2026-12-13', e: '2026-12-14', s: '' }],
  ['Sat 2-6', { d: '2026-12-12', s: '14:00', f: '18:00' }], // hours on Saturday, not Saturday 2 January
  ['Hi, 2 of us at 10am Sat', { d: '2026-12-12', s: '10:00' }],
  ['Room 101 at 4pm Weds', { d: '2026-12-09', s: '16:00' }],
  ['tonight at 8', { d: '2026-12-07', s: '20:00' }],
  ['tonight 7-11', { d: '2026-12-07', s: '19:00', f: '23:00' }],
  ['Booking 1/2 day 18 Dec', { d: '2026-12-18', s: '09:00', f: '13:00', rough: true, amb: false }], // half a day, not 1 February
  ['Christmas Eve, 3 hours', { d: '2026-12-24', s: '' }],
  ["New Year's Eve party 9pm-1am", { d: '2026-12-31', s: '21:00', f: '01:00' }],
  ['Fri 18 - 20th', { d: '2026-12-18', e: '2026-12-20' }],
  ['Sun 13 Dec 10am, ref 07700 900123, £450', { d: '2026-12-13', s: '10:00', f: '' }],
  ['Call 555-123-4567 to confirm. Date: 12/18', { d: '2026-12-18', s: '' }, 'both'],
  ['Mon Amour Bakery promo\nFri 18 Dec', { d: '2026-12-18' }], // a capitalised Mon starting a name is not Monday
  ['Sat down with the client about the edit', null],
  ['March 4th Street Fair, Sat 19 Dec', { d: '2026-12-19' }],
  ["I'll call you at 7 re: Dec 19", { d: '2026-12-19', s: '' }],
  ['see you Fri 9am', { d: '2026-12-11', s: '09:00' }],
  // ---- not dates, and odd input ----
  ['3-4 people', null], ['2-3 cameras', null], ['1st AC needed', null], ['I may 2 things', null], ['sat 2 cameras', null],
  ['asdf', null], ['', null], ['   ', null], ['{}[]()', null], ['99/99', null], ['31/31', null], ['0/5', null], ['32 Dec', null], ['Feb 30', null],
  ['13-14', null],
];

(async () => {
  const { parseWhen, parseWhenList, titleLine, deviceDayFirst } = await import(pathToFileURL(path.join(ROOT, 'js', 'when-parse.js')).href);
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
  ok('a date in the past is said to be (passed), today is not', parseWhen('6 Dec', { now: NOW }).passed === true && parseWhen('today', { now: NOW }).passed === false && parseWhen('7 Dec', { now: NOW }).flags.length === 0);

  // ---- a whole schedule (parseWhenList) ----
  const L = parseWhenList(SCHEDULE, { now: NOW, dayFirst: true });
  const want = [
    // date, end date, kind, tags, title, heading's start
    ['2026-12-02', '', 'shoot', ['SHOOT'], '2261024_WE Mktg_Helping Customers Decide Video', 'Video Shoots'],
    ['2026-12-07', '', 'shoot', ['HOLD for SETUP'], '261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt', 'Video Shoots'],
    ['2026-12-08', '', 'shoot', ['SHOOT'], '261022_CORP_Future of Work Podcast Tim Garippa and Craig Funt', 'Video Shoots'],
    ['2026-12-09', '', 'shoot', ['CREW CALL', 'SHOOT'], '261112_CORP_Future of Work Podcast_San Francisco', 'Video Shoots'],
    ['2026-12-11', '', 'shoot', ['CREW CALL', 'SHOOT'], '261004_CORP_Sustainability Video', 'Video Shoots'],
    ['2026-12-14', '', 'shoot', ['CREW CALL', 'SHOOT'], '260912_WE Mktg_What Training to Sell - Intro', 'Video Shoots'],
    ['2026-12-16', '', 'shoot', ['CREW CALL', 'SHOOT'], '260220R01_WE Mktg_Recertification Explainer', 'Video Shoots'],
    ['2026-12-01', '', 'meeting', [], 'Sustainability Location Scout: CX Center', 'Team & Work'],
    ['2026-12-03', '', 'meeting', [], 'Workday & Magnific', 'Team & Work'],
    ['2026-12-07', '', 'meeting', [], 'WEMG Weekly Status Meeting & WEMG Weekly Team Meeting (Dec 7)', 'Team & Work'],
    ['2026-12-14', '', 'meeting', [], 'WEMG Weekly Status Meeting & WEMG Weekly Team Meeting (Dec 7)', 'Team & Work'],
    ['2026-12-08', '', 'meeting', [], 'C1.ai Launch GCO Webinar', 'Team & Work'],
    ['2026-12-09', '', 'meeting', [], 'Prod/Post Bi-weekly Meeting & Touring TX Podcast Studio', 'Team & Work'],
    ['2026-12-16', '', 'meeting', [], 'FY27 Q4 Workday Town Hall', 'Team & Work'],
    ['2026-12-07', '2026-12-12', 'event', [], 'Giving & Doing Week', 'Holiday & Team'],
    ['2026-12-08', '', 'event', [], 'WE White Elephant & Cookie Exchange', 'Holiday & Team'],
    ['2026-12-09', '', 'event', [], 'December Show and Tell', 'Holiday & Team'],
    ['2026-12-10', '', 'event', [], 'CX Holiday Breakfast & CX Giving & Doing Day in Pleasanton', 'Holiday & Team'],
    ['2026-12-14', '', 'event', [], 'LX Holiday Cheer', 'Holiday & Team'],
    ['2026-12-17', '', 'event', [], 'WEMG Winter Wonderland Holiday Party', 'Holiday & Team'],
  ];
  const got = L.items.map(i => [i.date, i.endDate, i.kind, i.tags, i.title, i.heading]);
  const diff = want.map((w, i) => { const g = got[i]; return g && w[0] === g[0] && w[1] === g[1] && w[2] === g[2] && JSON.stringify(w[3]) === JSON.stringify(g[3]) && w[4] === g[4] && g[5].startsWith(w[5]) ? '' : `#${i}: ${JSON.stringify(g)}`; }).filter(Boolean);
  ok('the schedule: 20 items (one per date), each with its date in 2026, kind, tags, title and heading', L.items.length === 20 && !diff.length, diff.join(' | ') || String(L.items.length));
  ok('the schedule: Dec 1 to Dec 3 are this December, not next year’s (the year closest to today), and year is 2026', L.year === 2026 && L.items.every(i => i.date.startsWith('2026-')));
  const two = L.items.filter(i => /WEMG Weekly Status/.test(i.title));
  ok('“Dec 7 & Dec 14”: two items, one per date, each knowing both', two.length === 2 && two.every(i => JSON.stringify(i.dates) === '["2026-12-07","2026-12-14"]'));
  ok('“Dec 7–12”: one item, a range', L.items.some(i => i.title === 'Giving & Doing Week' && i.date === '2026-12-07' && i.endDate === '2026-12-12'));
  ok('a colon in the title stays in it (“Sustainability Location Scout: CX Center”)', L.items[7].title === 'Sustainability Location Scout: CX Center');
  ok('“-UPDATED” is taken off the title and noted', L.items[19].updated === true && L.items.filter(i => i.updated).length === 1);
  ok('no times in the sample: every item is all day', L.items.every(i => !i.start && !i.end));
  const G = L.groups;
  const fw = G.filter(g => /^261022_/.test(g.title));
  ok('the same project on Dec 7 and Dec 8 is one group, Mon 7 – Tue 8 Dec, with both tags', fw.length === 1 && fw[0].date === '2026-12-07' && fw[0].endDate === '2026-12-08' && fw[0].items.length === 2 && JSON.stringify(fw[0].tags) === '["HOLD for SETUP","SHOOT"]' && fw[0].kind === 'shoot');
  ok('after combining, 6 shoot groups, 7 meeting groups and 6 event groups', G.filter(g => g.kind === 'shoot').length === 6 && G.filter(g => g.kind === 'meeting').length === 7 && G.filter(g => g.kind === 'event').length === 6, G.map(g => g.kind).join(','));
  ok('the weekly meeting on Dec 7 and Dec 14 is not combined (a week apart)', G.filter(g => /WEMG Weekly Status/.test(g.title)).length === 2);
  // December into January: each line its own closest year
  const NY = parseWhenList('Shoots:\nDec 29: [SHOOT] Harbour promo\nDec 30: [SHOOT] Harbour promo\nJan 4: [SHOOT] Brand film\n5 Jan - Meeting with Sam\nJan 12\tWrap party', { now: NOW });
  ok('a list from December into January: the January dates are 2027', JSON.stringify(NY.items.map(i => i.date)) === '["2026-12-29","2026-12-30","2027-01-04","2027-01-05","2027-01-12"]', JSON.stringify(NY.items.map(i => i.date)));
  ok('…Dec 29 and 30 make one group; “ - ” and a tab also part the date from the title; kinds from the tags, the heading and the title', NY.groups.length === 4 && NY.groups[0].endDate === '2026-12-30' && NY.items[3].title === 'Meeting with Sam' && NY.items[3].kind === 'shoot' && NY.items[4].title === 'Wrap party', JSON.stringify(NY.groups.map(g => [g.date, g.endDate, g.title, g.kind])));
  const T2 = parseWhenList('Dec 9, 9am-5pm: [SHOOT] Podcast\nDec 10: Shoot at 2pm\nDec 11 & 12: Recce\nkind of nothing here\nHi: are you free?', { now: NOW });
  ok('times on a line (in the date part, or plainly in the title); “Dec 11 & 12” is two dates; lines that are not dated are left out', T2.items.length === 4 && T2.items[0].start === '09:00' && T2.items[0].end === '17:00' && T2.items[1].start === '14:00' && T2.items[2].date === '2026-12-11' && T2.items[3].date === '2026-12-12' && T2.items[1].kind === 'shoot' && T2.items[2].kind === 'other', JSON.stringify(T2.items.map(i => [i.date, i.start, i.end, i.title, i.kind])));
  const odd2 = [null, undefined, 42, {}, '', ':\n:\n', 'x'.repeat(200000), 'Dec 9: '.repeat(3000), '[[[[]]]]: [SHOOT]'];
  let threw2 = ''; for (const x of odd2) { try { const r = parseWhenList(x, { now: NOW }); if (!Array.isArray(r.items) || !Array.isArray(r.groups)) threw2 += 'shape; '; } catch (e) { threw2 += e.message + '; '; } }
  ok('parseWhenList never throws, and always gives items and groups', !threw2, threw2);
  ok('a message with one date is no list', parseWhenList('Hi! Are you free Saturday 12th Dec for a wedding, 2pm till 10pm at the Grange? Thanks', { now: NOW }).items.length === 0);
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
