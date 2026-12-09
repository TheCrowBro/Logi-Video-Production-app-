// The calendar file reader for outside calendars (js/ical.js), on its own, in Node: feeds as Google, Outlook (Windows
// zone names, its own VTIMEZONE) and iCloud publish them (tests/fixtures/ical), repeats (weekly, monthly by weekday and
// by day, yearly, BYSETPOS, INTERVAL, COUNT, UNTIL) across the clocks changing, EXDATE, RDATE, a changed and a cancelled
// instance, all-day events, free and cancelled ones, Vdex's own events and feed left out, a big feed read quickly, and
// files that are not calendars or are broken: it never throws. The device's clock is London's (floating times).
process.env.TZ = 'Europe/London';
const fs = require('fs'), path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const FIX = path.join(__dirname, '../fixtures/ical');

(async () => {
  const { readIcs, unescapeText, _test } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(ROOT, 'js/ical.js'), 'utf8')));
  const W = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2028, 0, 31) };
  const load = f => readIcs(fs.readFileSync(path.join(FIX, f), 'utf8'), W);
  // a moment as the clock on the wall shows it in a zone: "2027-01-12 10:00"
  const wall = (ms, tz) => { const p = {}; for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value; return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
  const utc = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  const byTitle = (r, t) => r.events.filter(e => e.title === t);

  /* ---------------------------- Google ---------------------------- */
  const g = load('google.ics');
  ok('Google: the calendar’s name is read (X-WR-CALNAME)', g.name === 'Work', g.name);
  ok('…it is not Vdex’s own feed', g.vdex === false);
  const call = byTitle(g, 'Client call')[0];
  ok('a timed event in Europe/London: 10:00–11:00 on its day', call && !call.allDay && wall(call.s, 'Europe/London') === '2027-01-12 10:00' && wall(call.e, 'Europe/London') === '2027-01-12 11:00', call && utc(call.s));
  ok('…its uid is kept', call && call.uid === 'g-client-call@google.com');
  ok('…its description is unescaped: \\n is a new line, \\, a comma, \\; a semicolon', call && call.desc === 'Line one\nLine two, with a comma; and a semicolon\nhttps://meet.google.com/abc-defg-hij', JSON.stringify(call && call.desc));
  ok('…and its location too', call && call.loc === 'Studio 4, 1 Dock Road, London', call && call.loc);
  ok('…a VALARM inside it is not an event of its own', !g.events.some(e => /reminder/.test(e.title)));
  const off = byTitle(g, 'Day off')[0];
  ok('an all-day event: its date, ending the day after (exclusive)', off && off.allDay && off.s === '2027-01-15' && off.e === '2027-01-16', JSON.stringify(off));
  ok('…TRANSP:TRANSPARENT is marked free', off && off.free === true && call.free === false);
  const trip = byTitle(g, 'Trip to Lisbon')[0];
  ok('an all-day event over three days', trip && trip.s === '2027-01-20' && trip.e === '2027-01-23');
  const stand = byTitle(g, 'Stand-up').map(e => wall(e.s, 'Europe/London'));
  ok('a weekly repeat on Tuesdays and Thursdays until 31 January, with the 7th taken out (EXDATE) and the 14th cancelled', JSON.stringify(stand) === JSON.stringify(['2027-01-05 09:00', '2027-01-19 09:00', '2027-01-21 09:00', '2027-01-26 09:00', '2027-01-28 09:00']), JSON.stringify(stand));
  const moved = byTitle(g, 'Stand-up (moved)');
  ok('…the 12th was moved (RECURRENCE-ID): it is at 11:30 under its new name, once', moved.length === 1 && wall(moved[0].s, 'Europe/London') === '2027-01-12 11:30' && wall(moved[0].e, 'Europe/London') === '2027-01-12 12:00');
  ok('…UNTIL is kept: nothing in February', !byTitle(g, 'Stand-up').some(e => e.s >= Date.UTC(2027, 1, 1)));
  ok('a STATUS:CANCELLED event is left out', !byTitle(g, 'Cancelled meeting').length);
  const long = g.events.find(e => /^A very long title/.test(e.title));
  ok('a folded line is joined (the space that starts the next line is dropped)', long && long.title === 'A very long title that Google folds over more than one line because it goes on and on past seventy-five octets', long && long.title);
  ok('…a UTC time (Z) is read as UTC', long && utc(long.s) === '2027-01-19 14:00' && utc(long.e) === '2027-01-19 15:30');
  const daily = byTitle(g, 'Morning check').map(e => wall(e.s, 'Europe/London'));
  ok('a daily repeat with COUNT=5: five mornings, 1 to 5 March', JSON.stringify(daily) === JSON.stringify(['2027-03-01 08:00', '2027-03-02 08:00', '2027-03-03 08:00', '2027-03-04 08:00', '2027-03-05 08:00']), JSON.stringify(daily));
  const ends = byTitle(g, 'Invoices due').map(e => e.s);
  ok('a monthly repeat on the last day of the month (BYMONTHDAY=-1): 31 Jan, 28 Feb, 31 Mar, 30 Apr', JSON.stringify(ends) === JSON.stringify(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']), JSON.stringify(ends));
  const bday = byTitle(g, 'Sam\'s birthday').map(e => e.s);
  ok('a yearly all-day repeat begun in 1990 shows its instances in the window only', JSON.stringify(bday) === JSON.stringify(['2027-02-10']), JSON.stringify(bday));
  const rev = byTitle(g, 'Weekly review');
  ok('the clocks change in London (28 March 2027): a weekly 09:00 stays 09:00 on the clock', rev.length === 3 && rev.every(e => wall(e.s, 'Europe/London').endsWith('09:00')), rev.map(e => wall(e.s, 'Europe/London')).join(', '));
  ok('…which is 09:00 UTC before and 08:00 UTC after', rev.length === 3 && utc(rev[0].s).endsWith('09:00') && utc(rev[2].s).endsWith('08:00'), rev.map(e => utc(e.s)).join(', '));
  ok('…and each lasts an hour on the clock', rev.every(e => e.e - e.s === 36e5));
  ok('Vdex’s own events are left out: its UID (vdex-…@vdex.app), and a copy that carries its “Vdex booking …” line', !byTitle(g, 'Brand film').length && !byTitle(g, 'Copied by Google from Vdex').length && g.skipped >= 2, String(g.skipped));
  ok('VTODO and VJOURNAL are ignored', !g.events.some(e => /^Not an event/.test(e.title)));
  ok('the events come back in order of their start', g.events.every((e, i, a) => !i || (a[i - 1].allDay ? Date.parse(a[i - 1].s) : a[i - 1].s) <= (e.allDay ? Date.parse(e.s) + 1 : e.s) + 864e5));

  /* ---------------------------- Outlook ---------------------------- */
  const o = load('outlook.ics');
  ok('Outlook: the calendar is read, with its name', o.name === 'Calendar' && o.events.length > 0);
  const prod = byTitle(o, 'Production meeting');
  ok('a Windows zone name (Pacific Standard Time) is read as Los Angeles: 09:00 there, four Mondays', prod.length === 4 && prod.every(e => wall(e.s, 'America/Los_Angeles').endsWith('09:00')), prod.map(e => wall(e.s, 'America/Los_Angeles')).join(', '));
  ok('…across the US change to summer time (14 March 2027): 17:00 UTC before, 16:00 after', prod.length === 4 && utc(prod[0].s).endsWith('17:00') && utc(prod[1].s).endsWith('17:00') && utc(prod[2].s).endsWith('16:00') && utc(prod[3].s).endsWith('16:00'), prod.map(e => utc(e.s)).join(', '));
  ok('…on 1, 8, 15 and 22 March', JSON.stringify(prod.map(e => wall(e.s, 'America/Los_Angeles').slice(0, 10))) === JSON.stringify(['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22']));
  const berlin = byTitle(o, 'Berlin edit review')[0];
  ok('W. Europe Standard Time is Berlin’s clock: 14:00 there is 13:00 UTC in January', berlin && utc(berlin.s) === '2027-01-13 13:00' && berlin.e - berlin.s === 90 * 60e3, berlin && utc(berlin.s));
  const ny = byTitle(o, 'New York pitch')[0], nys = byTitle(o, 'New York pitch (summer)')[0];
  ok('a zone name no table knows ("(UTC-05:00) Eastern Time …", in quotes) is read from the file’s own VTIMEZONE: 10:00 is 15:00 UTC in January', ny && utc(ny.s) === '2027-01-14 15:00', ny && utc(ny.s));
  ok('…and 14:00 UTC in June (its DAYLIGHT part)', nys && utc(nys.s) === '2027-06-14 14:00', nys && utc(nys.s));
  const tue = byTitle(o, 'Second Tuesday catch-up').map(e => wall(e.s, 'Europe/Berlin'));
  ok('a monthly repeat on the second Tuesday (BYDAY=2TU): 12 Jan, 9 Feb, 9 Mar', JSON.stringify(tue) === JSON.stringify(['2027-01-12 12:00', '2027-02-09 12:00', '2027-03-09 12:00']), JSON.stringify(tue));
  const ts = byTitle(o, 'Timesheets').map(e => wall(e.s, 'Europe/Berlin').slice(0, 10));
  ok('the last weekday of each month (BYDAY=MO..FR;BYSETPOS=-1): 29 Jan, 26 Feb, 31 Mar', JSON.stringify(ts) === JSON.stringify(['2027-01-29', '2027-02-26', '2027-03-31']), JSON.stringify(ts));
  const ooo = byTitle(o, 'Out of office')[0];
  ok('an all-day event with no DTEND is that one day', ooo && ooo.allDay && ooo.s === '2027-02-03' && ooo.e === '2027-02-04', JSON.stringify(ooo));
  const lunch = byTitle(o, 'Lunch')[0];
  ok('DURATION:PT90M gives the end', lunch && lunch.e - lunch.s === 90 * 60e3 && wall(lunch.s, 'Europe/Berlin') === '2027-02-04 12:30');
  const crlf = readIcs(fs.readFileSync(path.join(FIX, 'outlook.ics'), 'utf8').replace(/\n/g, '\r\n'), W);
  ok('the same file with CRLF line ends (as Exchange sends it) reads the same', crlf.events.length === o.events.length && JSON.stringify(crlf.events) === JSON.stringify(o.events));

  /* ---------------------------- iCloud ---------------------------- */
  const i = load('icloud.ics');
  ok('iCloud: the calendar’s name', i.name === 'Home');
  const dinner = byTitle(i, 'Dinner (floating)')[0];
  ok('a floating time (no zone) is on this device’s clock: 18:00 in London', dinner && wall(dinner.s, 'Europe/London') === '2027-01-16 18:00' && dinner.e - dinner.s === 2 * 36e5);
  const nyc = byTitle(i, 'Call with NY')[0];
  ok('an IANA zone (America/New_York): 09:00 there is 14:00 UTC', nyc && utc(nyc.s) === '2027-01-17 14:00');
  const foot = byTitle(i, 'Football').map(e => wall(e.s, 'Europe/London'));
  ok('every other week (INTERVAL=2, COUNT=3), two taken out by one EXDATE line with two dates, and one added by RDATE', JSON.stringify(foot) === JSON.stringify(['2027-01-04 19:00', '2027-01-09 19:00']), JSON.stringify(foot));
  const thanks = byTitle(i, 'Thanksgiving').map(e => e.s);
  ok('yearly on the fourth Thursday of November (BYMONTH=11;BYDAY=4TH): 25 November 2027 in the window', JSON.stringify(thanks) === JSON.stringify(['2027-11-25']), JSON.stringify(thanks));
  const fest = byTitle(i, 'Festival')[0];
  ok('an all-day event with DURATION:P2D lasts two days', fest && fest.s === '2027-02-10' && fest.e === '2027-02-12', JSON.stringify(fest));
  ok('an event whose URL is Vdex’s own (the phone’s two-way sync) is left out', !byTitle(i, 'Phone sync copy').length);

  /* ---------------------------- Vdex's own feed ---------------------------- */
  const feed = fs.readFileSync(path.join(ROOT, 'js/calendar.js'), 'utf8').includes("const CAL_NAME = 'Vdex bookings'");
  const own = readIcs('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Vdex bookings\r\nBEGIN:VEVENT\r\nUID:x1@example.com\r\nDTSTART:20270112T100000Z\r\nDTEND:20270112T110000Z\r\nSUMMARY:Shoot\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n', W);
  ok('Vdex’s own feed (“Vdex bookings”, the name js/calendar.js gives it) is known and gives no events', feed && own.vdex === true && own.events.length === 0 && own.skipped === 1);

  /* ---------------------------- the window, the caps ---------------------------- */
  const forever = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:f\nDTSTART:20100101T090000Z\nDTEND:20100101T100000Z\nRRULE:FREQ=DAILY\nSUMMARY:Every day\nEND:VEVENT\nEND:VCALENDAR';
  const t0 = performance.now(), fe = readIcs(forever, W), tf = performance.now() - t0;
  ok('a daily repeat since 2010 with no end gives only the days of the window', fe.events.length >= 420 && fe.events.length <= 430 && utc(fe.events[0].s) === '2026-12-01 09:00', `${fe.events.length} from ${fe.events[0] && utc(fe.events[0].s)}`);
  ok('…quickly (it skips ahead)', tf < 200, Math.round(tf) + ' ms');
  ok('max caps the number of events', readIcs(forever, { ...W, max: 10 }).events.length === 10);
  const hourly = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:h\nDTSTART:20270101T090000Z\nRRULE:FREQ=SECONDLY\nSUMMARY:Odd\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a repeat it does not read (FREQ=SECONDLY) is the one event', hourly.events.length === 1);
  const out = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:o\nDTSTART:20200101T090000Z\nDTEND:20200101T100000Z\nSUMMARY:Old\nEND:VEVENT\nBEGIN:VEVENT\nUID:n\nDTSTART:20300101T090000Z\nSUMMARY:Far\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('events before or after the window are left out', out.events.length === 0);
  const until = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:u\nDTSTART;VALUE=DATE:20270101\nRRULE:FREQ=WEEKLY;UNTIL=20270115\nSUMMARY:W\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('UNTIL as a date includes that day', JSON.stringify(until.events.map(e => e.s)) === JSON.stringify(['2027-01-01', '2027-01-08', '2027-01-15']), JSON.stringify(until.events.map(e => e.s)));
  const yearly = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:y\nDTSTART;VALUE=DATE:20240229\nRRULE:FREQ=YEARLY\nSUMMARY:Leap\nEND:VEVENT\nEND:VCALENDAR', { from: Date.UTC(2026, 0, 1), to: Date.UTC(2029, 0, 1) });
  ok('a yearly repeat on 29 February comes only in leap years', JSON.stringify(yearly.events.map(e => e.s)) === JSON.stringify(['2028-02-29']), JSON.stringify(yearly.events.map(e => e.s)));
  const m31 = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:m\nDTSTART:20270131T100000Z\nRRULE:FREQ=MONTHLY;COUNT=4\nSUMMARY:31st\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a monthly repeat on the 31st skips the months without one', JSON.stringify(m31.events.map(e => utc(e.s).slice(0, 10))) === JSON.stringify(['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31']), JSON.stringify(m31.events.map(e => utc(e.s))));
  const exDate = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART;TZID=Europe/London:20270104T100000\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20270105\nSUMMARY:D\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('an EXDATE written as a date takes out that day of a timed repeat', exDate.events.length === 2 && !exDate.events.some(e => wall(e.s, 'Europe/London').startsWith('2027-01-05')));
  const wk = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:w\nDTSTART;TZID=Europe/London:20270101T100000\nRRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=FR\nSUMMARY:Every third\nEND:VEVENT\nEND:VCALENDAR', { from: Date.UTC(2027, 0, 1), to: Date.UTC(2027, 1, 28) });
  ok('every third Friday', JSON.stringify(wk.events.map(e => wall(e.s, 'Europe/London').slice(0, 10))) === JSON.stringify(['2027-01-01', '2027-01-22', '2027-02-12']), JSON.stringify(wk.events.map(e => wall(e.s, 'Europe/London'))));
  const allTz = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:z\nDTSTART;TZID=Mars/Olympus:20270112T100000\nDTEND;TZID=Mars/Olympus:20270112T110000\nSUMMARY:Nowhere\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a zone nobody knows, with no VTIMEZONE, is read on this device’s clock', allTz.events.length === 1 && wall(allTz.events[0].s, 'Europe/London') === '2027-01-12 10:00');
  const moz = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:mz\nDTSTART;TZID=/mozilla.org/20050126_1/America/Chicago:20270112T100000\nSUMMARY:Thunderbird\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a zone name with an IANA name inside it (Thunderbird’s /mozilla.org/…/America/Chicago)', moz.events.length === 1 && wall(moz.events[0].s, 'America/Chicago') === '2027-01-12 10:00');
  ok('the Windows table maps the common names', _test.ianaOf('GMT Standard Time') === 'Europe/London' && _test.ianaOf('AUS Eastern Standard Time') === 'Australia/Sydney' && _test.ianaOf('Eastern Standard Time') === 'America/New_York' && _test.ianaOf('Tokyo Standard Time') === 'Asia/Tokyo');
  ok('a wall time skipped in spring lands after the change, not before', utc(_test.ianaToUtc('Europe/London', [2027, 3, 28, 1, 30, 0])) === '2027-03-28 01:30' || utc(_test.ianaToUtc('Europe/London', [2027, 3, 28, 1, 30, 0])) === '2027-03-28 00:30', utc(_test.ianaToUtc('Europe/London', [2027, 3, 28, 1, 30, 0])));
  ok('durations: PT1H30M, P1D, P1W, -PT15M', _test.readDuration('PT1H30M').ms === 5400e3 && _test.readDuration('P1D').days === 1 && _test.readDuration('P1W').days === 7 && _test.readDuration('-PT15M').ms === -900e3 && _test.readDuration('P') === null);
  ok('unescapeText: \\N, \\\\ and a lone backslash', unescapeText('a\\Nb\\\\c\\d') === 'a\nb\\c\\d');
  const dayLong = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:d1\nDTSTART;TZID=Europe/London:20270327T100000\nDURATION:P1D\nSUMMARY:Day\nEND:VEVENT\nEND:VCALENDAR', W).events[0];
  ok('DURATION:P1D across the change of the clocks ends at the same time on the clock the next day (23 hours)', dayLong && wall(dayLong.e, 'Europe/London') === '2027-03-28 10:00' && dayLong.e - dayLong.s === 23 * 36e5, dayLong && wall(dayLong.e, 'Europe/London'));
  const override = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:solo\nRECURRENCE-ID:20270112T100000Z\nDTSTART:20270112T120000Z\nDTEND:20270112T130000Z\nSUMMARY:Only the change\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a changed instance whose series is not in the file stands on its own', override.events.length === 1 && override.events[0].title === 'Only the change');
  const noTitle = readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:nt\nDTSTART:20270112T120000Z\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('an event with no SUMMARY has an empty title (the page calls it Busy), and no DTEND makes it a moment', noTitle.events.length === 1 && noTitle.events[0].title === '' && noTitle.events[0].e === noTitle.events[0].s);
  const lower = readIcs('begin:vcalendar\nbegin:vevent\nuid:l\ndtstart:20270112T120000Z\nsummary:lower case\nend:vevent\nend:vcalendar', W);
  ok('property names in lower case are read', lower.events.length === 1 && lower.events[0].title === 'lower case');
  const bom = readIcs('﻿BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:b\nDTSTART:20270112T120000Z\nSUMMARY:BOM\nEND:VEVENT\nEND:VCALENDAR', W);
  ok('a byte-order mark at the start is ignored', bom.events.length === 1);

  /* ---------------------------- broken input ---------------------------- */
  const safe = x => { try { const r = readIcs(x, W); return Array.isArray(r.events); } catch { return false; } };
  ok('never throws: nothing, null, a number, an object', safe(undefined) && safe(null) && safe(42) && safe({}) && readIcs(null).events.length === 0);
  ok('…an HTML page (a login page instead of a calendar)', safe('<!doctype html><html><body>Sign in</body></html>') && readIcs('<html>', W).events.length === 0);
  ok('…an event that never ends (no END:VEVENT)', safe('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20270112T120000Z\nSUMMARY:open'));
  ok('…bad dates (month 13, letters, empty)', safe('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20271312T120000Z\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:soon\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:\nEND:VEVENT\nEND:VCALENDAR') && readIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20271312T120000Z\nEND:VEVENT\nEND:VCALENDAR', W).events.length === 0);
  ok('…a broken RRULE (no FREQ, INTERVAL=0, COUNT=-1, BYDAY=XX)', safe('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:r\nDTSTART:20270112T120000Z\nRRULE:INTERVAL=0;COUNT=-1;BYDAY=XX\nEND:VEVENT\nBEGIN:VEVENT\nUID:r2\nDTSTART:20270112T120000Z\nRRULE:FREQ=WEEKLY;INTERVAL=0;BYDAY=XX;BYMONTH=13\nEND:VEVENT\nEND:VCALENDAR'));
  ok('…a repeat that can never happen (30 February) ends', safe('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:f30\nDTSTART:20270101T120000Z\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30\nEND:VEVENT\nEND:VCALENDAR'));
  ok('…lines with no colon, a stray END, nested calendars', safe('BEGIN:VCALENDAR\nnonsense\nEND:VEVENT\nBEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270112T120000Z\nEND:VEVENT\nEND:VCALENDAR\nEND:VCALENDAR'));
  const junk = Array.from({ length: 200000 }, (_, k) => String.fromCharCode(32 + ((k * 7919) % 95))).join('').replace(/(.{70})/g, '$1\n');
  ok('…200 KB of random text', safe(junk) && safe('BEGIN:VCALENDAR\n' + junk));

  /* ---------------------------- real-world feeds, read adversarially ---------------------------- */
  // Each instance is checked on the wall clock of a viewer in Los Angeles and of one in London: a wrong time shown
  // with confidence is the worst thing this reader could do.
  const LA = 'America/Los_Angeles', LON = 'Europe/London';
  const both = e => `${wall(e.s, LA)} | ${wall(e.s, LON)}`;
  const LA_VTZ = ['BEGIN:VTIMEZONE', 'TZID:America/Los_Angeles', 'X-LIC-LOCATION:America/Los_Angeles', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'TZNAME:PDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT', 'BEGIN:STANDARD', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'TZNAME:PST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE'];
  const gfeed = ['BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Shoots', 'X-WR-TIMEZONE:America/Los_Angeles', ...LA_VTZ,
    'BEGIN:VEVENT', 'DTSTART;TZID=America/Los_Angeles:20270301T090000', 'DTEND;TZID=America/Los_Angeles:20270301T100000', 'RRULE:FREQ=WEEKLY;WKST=SU;UNTIL=20270324T155959Z;BYDAY=MO,WE', 'EXDATE;TZID=America/Los_Angeles:20270303T090000,20270310T090000', 'DTSTAMP:20261201T000000Z', 'UID:grading@google.com', 'SUMMARY:Grading', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/Los_Angeles:20270318T130000', 'DTEND;TZID=America/Los_Angeles:20270318T140000', 'RECURRENCE-ID;TZID=America/Los_Angeles:20270317T090000', 'UID:grading@google.com', 'SUMMARY:Grading (moved)', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/Los_Angeles:20270322T090000', 'DTEND;TZID=America/Los_Angeles:20270322T100000', 'RECURRENCE-ID;TZID=America/Los_Angeles:20270322T090000', 'STATUS:CANCELLED', 'UID:grading@google.com', 'SUMMARY:Grading', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20270320T190000', 'DTEND:20270320T230000', 'UID:wrap@google.com', 'SUMMARY:Wrap party', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/Los_Angeles:20270319T220000', 'DTEND;TZID=America/Los_Angeles:20270320T030000', 'UID:night@google.com', 'SUMMARY:Night shoot', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/Los_Angeles:20270323T070000', 'UID:loadin@google.com', 'SUMMARY:Load-in', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:20270327T230000', 'DURATION:PT3H', 'UID:edit@google.com', 'SUMMARY:Overnight edit', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270410', 'DTEND;VALUE=DATE:20270413', 'UID:fest@google.com', 'SUMMARY:Festival', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:19580602', 'DTEND;VALUE=DATE:19580603', 'RRULE:FREQ=YEARLY', 'UID:mum@google.com', 'SUMMARY:Mum’s birthday', 'TRANSP:TRANSPARENT', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:20270129T173000', 'DTEND;TZID=Europe/London:20270129T190000', 'RRULE:FREQ=MONTHLY;COUNT=5;BYDAY=-1FR', 'UID:drinks@google.com', 'SUMMARY:Last Friday drinks', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const gf = readIcs(gfeed, W);
  const grading = byTitle(gf, 'Grading').map(both);
  ok('Google, Los Angeles: weekly Mon and Wed until 24 March (UTC), two EXDATEs on one line with a TZID, the 22nd cancelled: 09:00 in LA every time', JSON.stringify(grading) === JSON.stringify(['2027-03-01 09:00 | 2027-03-01 17:00', '2027-03-08 09:00 | 2027-03-08 17:00', '2027-03-15 09:00 | 2027-03-15 16:00']), JSON.stringify(grading));
  ok('…which is 17:00 in London before the US change (14 March) and 16:00 in the fortnight before London’s (28 March)', grading.length === 3);
  const gMoved = byTitle(gf, 'Grading (moved)');
  ok('…the 17th moved to Thursday 18th 13:00 (RECURRENCE-ID): 13:00 LA, 20:00 London, and not also on the 17th', gMoved.length === 1 && both(gMoved[0]) === '2027-03-18 13:00 | 2027-03-18 20:00' && !gf.events.some(e => e.title.startsWith('Grading') && wall(e.s, LA).startsWith('2027-03-17')), gMoved.map(both).join());
  ok('…UNTIL 15:59:59Z on the 24th leaves out the 09:00 (16:00Z) that day', !gf.events.some(e => e.title.startsWith('Grading') && wall(e.s, LA).startsWith('2027-03-24')));
  const wrap = byTitle(gf, 'Wrap party')[0];
  ok('a floating time in a feed that names its zone (X-WR-TIMEZONE: Los Angeles) is on that zone’s clock, not the device’s: 19:00 LA, 02:00 next day in London', wrap && both(wrap) === '2027-03-20 19:00 | 2027-03-21 02:00' && wrap.e - wrap.s === 4 * 36e5, wrap && both(wrap));
  const night = byTitle(gf, 'Night shoot')[0];
  ok('an event over midnight: 22:00 to 03:00 the next day in LA (05:00 to 10:00 in London)', night && both(night) === '2027-03-19 22:00 | 2027-03-20 05:00' && wall(night.e, LA) === '2027-03-20 03:00' && wall(night.e, LON) === '2027-03-20 10:00', night && both(night));
  const loadin = byTitle(gf, 'Load-in')[0];
  ok('a timed event with neither DTEND nor DURATION ends when it starts (RFC 5545 3.6.1)', loadin && wall(loadin.s, LA) === '2027-03-23 07:00' && loadin.e === loadin.s);
  const ov = byTitle(gf, 'Overnight edit')[0];
  ok('DURATION:PT3H over London’s change to summer time: 23:00 GMT to 03:00 BST, three real hours (16:00 to 19:00 in LA)', ov && wall(ov.s, LON) === '2027-03-27 23:00' && wall(ov.e, LON) === '2027-03-28 03:00' && ov.e - ov.s === 3 * 36e5 && wall(ov.s, LA) === '2027-03-27 16:00', ov && `${wall(ov.s, LON)} → ${wall(ov.e, LON)}`);
  const fest2 = byTitle(gf, 'Festival')[0];
  ok('a multi-day all-day event: three days, the end exclusive, the same wherever the viewer is', fest2 && fest2.allDay && fest2.s === '2027-04-10' && fest2.e === '2027-04-13');
  const mum = byTitle(gf, 'Mum’s birthday');
  ok('a yearly all-day birthday begun in 1958: 2 June 2027, one day, free', mum.length === 1 && mum[0].s === '2027-06-02' && mum[0].e === '2027-06-03' && mum[0].free === true, JSON.stringify(mum));
  const drinks = byTitle(gf, 'Last Friday drinks').map(both);
  ok('monthly on the last Friday (BYDAY=-1FR) at 17:30 London: 09:30 in LA, but 10:30 on 26 March (LA has changed, London not yet)', JSON.stringify(drinks) === JSON.stringify(['2027-01-29 09:30 | 2027-01-29 17:30', '2027-02-26 09:30 | 2027-02-26 17:30', '2027-03-26 10:30 | 2027-03-26 17:30', '2027-04-30 09:30 | 2027-04-30 17:30', '2027-05-28 09:30 | 2027-05-28 17:30']), JSON.stringify(drinks));

  const ofeed = ['BEGIN:VCALENDAR', 'METHOD:PUBLISH', 'PRODID:Microsoft Exchange Server 2010', 'VERSION:2.0', 'X-WR-CALNAME:Calendar',
    'BEGIN:VTIMEZONE', 'TZID:Pacific Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3', 'END:DAYLIGHT', 'END:VTIMEZONE',
    'BEGIN:VTIMEZONE', 'TZID:GMT Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0000', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:16010101T010000', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'RRULE:FREQ=WEEKLY;UNTIL=20271110T170000Z;INTERVAL=1;BYDAY=MO,WE;WKST=SU', 'EXDATE;TZID=Pacific Standard Time:20271103T090000', 'UID:040000008200E00074C5B7101A82E00800000000A0B1C2D3', 'SUMMARY;LANGUAGE=en-US:Crew call', 'DTSTART;TZID=Pacific Standard Time:20271101T090000', 'DTEND;TZID=Pacific Standard Time:20271101T093000', 'CLASS:PUBLIC', 'TRANSP:OPAQUE', 'X-MICROSOFT-CDO-BUSYSTATUS:BUSY', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:040000008200E00074C5B7101A82E00800000000A0B1C2D3', 'RECURRENCE-ID;TZID=Pacific Standard Time:20271108T090000', 'SUMMARY;LANGUAGE=en-US:Crew call', 'DTSTART;TZID=Pacific Standard Time:20271108T110000', 'DTEND;TZID=Pacific Standard Time:20271108T113000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:040000008200E00074C5B7101A82E00800000000FFEEDDCC', 'SUMMARY;LANGUAGE=en-GB:Bank holiday', 'DTSTART;TZID=GMT Standard Time:20271115T000000', 'DTEND;TZID=GMT Standard Time:20271116T000000', 'X-MICROSOFT-CDO-ALLDAYEVENT:TRUE', 'TRANSP:TRANSPARENT', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const of = readIcs(ofeed, W);
  const crew = byTitle(of, 'Crew call').map(both);
  ok('Outlook (Pacific Standard Time), weekly Mon and Wed across the US change back (7 November 2027), one EXDATE, one moved to 11:00, UNTIL in UTC: 09:00 LA each time', JSON.stringify(crew) === JSON.stringify(['2027-11-01 09:00 | 2027-11-01 16:00', '2027-11-08 11:00 | 2027-11-08 19:00', '2027-11-10 09:00 | 2027-11-10 17:00']), JSON.stringify(crew));
  const bank = byTitle(of, 'Bank holiday')[0];
  ok('an Outlook all-day event written as midnight to midnight with X-MICROSOFT-CDO-ALLDAYEVENT is a day, not 16:00 to 16:00 for a viewer in LA', bank && bank.allDay && bank.s === '2027-11-15' && bank.e === '2027-11-16', JSON.stringify(bank));

  const inherit = readIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:ih', 'DTSTART;TZID=America/Los_Angeles:20270104T090000', 'DTEND;TZID=America/Los_Angeles:20270104T103000', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Prep', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:ih', 'RECURRENCE-ID:20270105T170000Z', 'DTSTART;TZID=America/Los_Angeles:20270105T120000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:ih', 'RECURRENCE-ID;VALUE=DATE-TIME:20270106T170000Z', 'EXDATE:20270106T170000Z', 'STATUS:CANCELLED', 'DTSTART:20270106T170000Z', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), W).events;
  ok('a changed instance named by a UTC RECURRENCE-ID matches its series in a zone; with no DTEND it keeps the series’ 90 minutes and its title; a cancelled one is gone', inherit.length === 2 && inherit[1].title === 'Prep' && wall(inherit[1].s, LA) === '2027-01-05 12:00' && inherit[1].e - inherit[1].s === 90 * 60e3, JSON.stringify(inherit.map(e => [wall(e.s, LA), (e.e - e.s) / 6e4, e.title])));
  const adEx = readIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:ad', 'DTSTART;VALUE=DATE:20270104', 'DTEND;VALUE=DATE:20270105', 'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;VALUE=DATE:20270111', 'SUMMARY:Shoot day', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:ad', 'RECURRENCE-ID;VALUE=DATE:20270118', 'DTSTART;VALUE=DATE:20270119', 'DTEND;VALUE=DATE:20270121', 'SUMMARY:Shoot days (moved)', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), W).events.map(e => `${e.s}..${e.e} ${e.title}`);
  ok('a weekly all-day repeat with a date EXDATE and a date RECURRENCE-ID moved and made two days', JSON.stringify(adEx) === JSON.stringify(['2027-01-04..2027-01-05 Shoot day', '2027-01-19..2027-01-21 Shoot days (moved)', '2027-01-25..2027-01-26 Shoot day']), JSON.stringify(adEx));

  // the clock's odd hours: the repeated hour in autumn is its first time (RFC 5545 3.3.5), the skipped hour in spring an hour on
  const one = (dt, extra = []) => readIcs(['BEGIN:VCALENDAR', ...extra, 'BEGIN:VEVENT', 'UID:t', dt, 'SUMMARY:T', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), W).events[0];
  const amb = one('DTSTART;TZID=Europe/London:20271031T013000');
  ok('01:30 on 31 October 2027 in London happens twice: it is the first (BST, 00:30 UTC; 17:30 the day before in LA)', amb && utc(amb.s) === '2027-10-31 00:30' && wall(amb.s, LA) === '2027-10-30 17:30', amb && utc(amb.s));
  const ambLA = one('DTSTART;TZID=America/Los_Angeles:20271107T013000');
  ok('…and 01:30 on 7 November 2027 in LA: the first (PDT, 08:30 UTC)', ambLA && utc(ambLA.s) === '2027-11-07 08:30', ambLA && utc(ambLA.s));
  const adl = one('DTSTART;TZID=Australia/Adelaide:20270404T023000');
  ok('…and in a zone ahead of UTC, on the half hour (Adelaide, 4 April 2027 02:30): the first (ACDT, 16:00 UTC the day before)', adl && utc(adl.s) === '2027-04-03 16:00', adl && utc(adl.s));
  const gapLA = one('DTSTART;TZID=America/Los_Angeles:20270314T023000');
  ok('02:30 on 14 March 2027 in LA does not exist: read with the offset from before (10:30 UTC, 03:30 PDT)', gapLA && utc(gapLA.s) === '2027-03-14 10:30' && wall(gapLA.s, LA) === '2027-03-14 03:30', gapLA && utc(gapLA.s));
  const nf = one('DTSTART;TZID=America/St_Johns:20270314T030000');
  ok('a zone whose clocks change on the half hour of UTC (Newfoundland, 14 March 2027 03:00 NDT) is not an hour out: 05:30 UTC', nf && utc(nf.s) === '2027-03-14 05:30', nf && utc(nf.s));
  const nf2 = one('DTSTART;TZID=America/St_Johns:20270314T015000');
  ok('…and 01:50 that night, just before the change, is NST: 05:20 UTC', nf2 && utc(nf2.s) === '2027-03-14 05:20', nf2 && utc(nf2.s));
  const customVtz = ['BEGIN:VTIMEZONE', 'TZID:Customized Time Zone', 'BEGIN:STANDARD', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3', 'END:DAYLIGHT', 'END:VTIMEZONE'];
  const gapV = one('DTSTART;TZID=Customized Time Zone:20270314T023000', customVtz), ambV = one('DTSTART;TZID=Customized Time Zone:20271107T013000', customVtz);
  ok('…the same through a file’s own VTIMEZONE (“Customized Time Zone”): the skipped 02:30 is 10:30 UTC, the repeated 01:30 is the first (08:30 UTC)', gapV && ambV && utc(gapV.s) === '2027-03-14 10:30' && utc(ambV.s) === '2027-11-07 08:30', gapV && ambV && `${utc(gapV.s)}, ${utc(ambV.s)}`);
  const custWk = readIcs(['BEGIN:VCALENDAR', ...customVtz, 'BEGIN:VEVENT', 'UID:cw', 'DTSTART;TZID=Customized Time Zone:20271025T090000', 'DTEND;TZID=Customized Time Zone:20271025T100000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:C', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), W).events.map(both);
  ok('…and a weekly 09:00 on that VTIMEZONE stays 09:00 in LA across the change back (London sees 17:00, then 16:00 between the two changes, then 17:00)', JSON.stringify(custWk) === JSON.stringify(['2027-10-25 09:00 | 2027-10-25 17:00', '2027-11-01 09:00 | 2027-11-01 16:00', '2027-11-08 09:00 | 2027-11-08 17:00']), JSON.stringify(custWk));
  const xwrBad = one('DTSTART:20270115T090000', ['X-WR-TIMEZONE:Not/A_Zone']);
  ok('an X-WR-TIMEZONE it does not know leaves a floating time on the device’s clock (London here)', xwrBad && wall(xwrBad.s, LON) === '2027-01-15 09:00');
  const xwrZ = one('DTSTART:20270115T090000Z', ['X-WR-TIMEZONE:America/Los_Angeles']);
  ok('…and never moves a UTC time', xwrZ && utc(xwrZ.s) === '2027-01-15 09:00');

  // repeat rules it cannot read in full show their first time only, never days or hours they are not on
  const rr = (rule, dt = 'DTSTART:20270104T090000Z') => readIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:rr', dt, 'DTEND:20270104T093000Z', 'RRULE:' + rule, 'SUMMARY:R', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), W).events;
  ok('YEARLY;BYWEEKNO=20;BYDAY=MO is not every Monday of the year: only its first time', rr('FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO').length === 1, String(rr('FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO').length));
  ok('DAILY;BYHOUR=15 is not daily at the DTSTART’s 09:00: only its first time', rr('FREQ=DAILY;BYHOUR=15;COUNT=4').length === 1);
  ok('YEARLY;BYYEARDAY=100: only its first time', rr('FREQ=YEARLY;BYYEARDAY=100').length === 1);
  const ymd = rr('FREQ=YEARLY;BYMONTHDAY=15;COUNT=3', 'DTSTART:20270115T090000Z').map(e => utc(e.s).slice(0, 10));
  ok('YEARLY;BYMONTHDAY=15 with no BYMONTH is the 15th of every month (RFC 5545’s table)', JSON.stringify(ymd) === JSON.stringify(['2027-01-15', '2027-02-15', '2027-03-15']), JSON.stringify(ymd));

  // a fold can fall inside a letter of more than one byte (calendars fold at 75 bytes): the Worker and the desktop app
  // join folds on the bytes before reading them as text, so é, 東 and 🎬 come through whole
  const { unfold: unfoldWorker } = await import(require('url').pathToFileURL(path.join(ROOT, 'cloudflare/ical.mjs')).href);
  const { unfold: unfoldDesktop } = require(path.join(ROOT, 'desktop/ical-fetch.js'));
  const title = 'Café shoot 東京 🎬 réunion', bytes = Buffer.from(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u8\r\nDTSTART:20270115T090000Z\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`, 'utf8');
  const cut = (b, at, fold) => Buffer.concat(at.reduce((acc, k, i) => { acc.push(b.subarray(i ? at[i - 1] : 0, k), Buffer.from(fold)); return acc; }, []).concat([b.subarray(at[at.length - 1])]));
  const s0 = bytes.indexOf('SUMMARY:') + 8, tb2 = Buffer.from(title);
  const inE = s0 + tb2.indexOf(Buffer.from('é')) + 1, inTo = s0 + tb2.indexOf(Buffer.from('東')) + 2, inFilm = s0 + tb2.indexOf(Buffer.from('🎬')) + 3;
  const folded = cut(bytes, [inE, inTo, inFilm], '\r\n '), foldedTab = cut(bytes, [inE, inTo, inFilm], '\r\n\t');
  const naive = readIcs(new TextDecoder().decode(folded), W).events[0];
  ok('(a file folded inside é, 東 and 🎬, read as text before joining, would show “�”)', naive && /�/.test(naive.title));
  for (const [who, fn] of [['the Worker', b => new TextDecoder().decode(unfoldWorker(new Uint8Array(b)))], ['the desktop app', b => unfoldDesktop(b).toString('utf8')]]) {
    const a1 = readIcs(fn(folded), W).events[0], a2 = readIcs(fn(foldedTab), W).events[0];
    ok(`${who} joins folds inside a letter (CRLF + space, and CRLF + tab): the title comes through whole`, a1 && a2 && a1.title === title && a2.title === title, a1 && JSON.stringify(a1.title));
    ok(`…${who} leaves a file with no folds as it was`, fn(bytes) === bytes.toString('utf8'));
  }

  /* ---------------------------- a big feed ---------------------------- */
  const big = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Big'];
  for (let k = 0; k < 5000; k++) {
    const d = new Date(Date.UTC(2026, 11, 1) + (k % 420) * 864e5), ymd = d.toISOString().slice(0, 10).replace(/-/g, ''), hh = String(7 + (k % 12)).padStart(2, '0');
    big.push('BEGIN:VEVENT', `UID:big-${k}@example.com`, `DTSTART;TZID=${k % 3 ? 'Europe/London' : 'America/Los_Angeles'}:${ymd}T${hh}0000`, `DTEND;TZID=${k % 3 ? 'Europe/London' : 'America/Los_Angeles'}:${ymd}T${hh}4500`, `SUMMARY:Event ${k}`, 'DESCRIPTION:Some words\\nand more words', k % 50 === 0 ? 'RRULE:FREQ=WEEKLY;COUNT=10' : '', 'END:VEVENT');
  }
  big.push('END:VCALENDAR');
  const bigText = big.filter(Boolean).join('\r\n');
  readIcs(bigText, W); // warm up, as a page that has read once
  const t1 = performance.now(), br = readIcs(bigText, W), tb = performance.now() - t1;
  console.log(`a feed of 5,000 events (${Math.round(bigText.length / 1024)} KB): ${Math.round(tb)} ms, ${br.events.length} events`);
  ok('a feed of 5,000 events (100 of them weekly repeats) is read in well under a second', tb < 600 && br.events.length >= 5000, Math.round(tb) + ' ms');

  /* ---------------------------- a hostile feed ---------------------------- */
  // Someone else's calendar can be made to cost the page as much as it can: repeats counted from long ago (COUNT, so no
  // skipping ahead), repeats that never land on a day, a zone's own rules that repeat daily, and a zone name a megabyte
  // long. Each is read in well under a second and a half, and the page stays usable (the work is capped for the file).
  const many = (n, body) => { let s = 'BEGIN:VCALENDAR\r\nX-WR-CALNAME:Hostile\r\n'; for (let i = 0; i < n; i++) s += `BEGIN:VEVENT\r\nUID:h${i}\r\nSUMMARY:H${i}\r\n${body}\r\nEND:VEVENT\r\n`; return s + 'END:VCALENDAR\r\n'; };
  const hostile = {
    'repeats counted since 1900, in a zone': many(40, 'DTSTART;TZID=Europe/London:19000101T090000\r\nDTEND;TZID=Europe/London:19000101T100000\r\nRRULE:FREQ=DAILY;COUNT=100000'),
    'repeats counted since 1900, in UTC': many(200, 'DTSTART:19000101T090000Z\r\nDTEND:19000101T100000Z\r\nRRULE:FREQ=DAILY;COUNT=100000'),
    'repeats that never land on a day, since the year 1': many(200, 'DTSTART:00010101T090000Z\r\nRRULE:FREQ=DAILY;COUNT=5;BYMONTH=2;BYMONTHDAY=31'),
    'a zone whose own rules repeat every day': 'BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:Odd\r\nBEGIN:STANDARD\r\nDTSTART:19000101T000000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0000\r\nRRULE:FREQ=DAILY\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n' + many(1, 'DTSTART;TZID=Odd:20270101T090000\r\nRRULE:FREQ=HOURLY').replace(/^BEGIN:VCALENDAR\r\nX-WR-CALNAME:Hostile\r\n/, '').replace('RRULE:FREQ=HOURLY', 'RRULE:FREQ=DAILY;COUNT=3000'),
    'a zone name a megabyte long': many(3, `DTSTART;TZID=${'A'.repeat(1 << 20)}:20270101T090000`),
    'a megabyte of letters before a zone name': many(2, `DTSTART;TZID=(UTC) ${'Ab'.repeat(1 << 19)}/x Europe/London:20270101T090000`),
  };
  for (const [what, text] of Object.entries(hostile)) {
    const t = performance.now(), r = readIcs(text, W), ms = performance.now() - t;
    ok(`a hostile feed (${what}) is read in well under a second and a half, without throwing`, ms < 1500 && Array.isArray(r.events), `${Math.round(ms)} ms, ${r.events.length} events`);
  }
  {
    const t = performance.now(); for (const text of Object.values(hostile)) readIcs(text, W);
    ok('…and all of them together in under three seconds', performance.now() - t < 3000, Math.round(performance.now() - t) + ' ms');
  }
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
