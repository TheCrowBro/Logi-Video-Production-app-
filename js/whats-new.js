// What's new: the notes for each version of Vdex, newest first, and the sheet that shows them.
// - Settings → General → About & Licence → What's new shows every version's notes, whenever someone wants them.
// - After a big update (a version marked big, or several versions at once of which one is big) the sheet opens by
//   itself, once, the first time Vdex starts on the new version, showing what came since the version this device last
//   ran. The setting beside the button (and in the sheet) turns that off: the notes stay in Settings.
// - A small update opens nothing.
// - A first start (the set-up walkthrough has not been seen) opens nothing: everything is new.
// - A device that used Vdex before these notes existed has seen none of them: it counts as coming from 1.4.0, so the
//   notes of 1.5.0 on (the teleprompter and the repairs) open once on its first start of this version.
// Every release adds its entry at the top (spec 152 checks that the current version has one): what is new, what
// changed, what was fixed, in the words of someone using Vdex, not the code's. A release with new features, or a
// change people should know of before they meet it, is big.
// Fetched only after the start (js/app.js) or from Settings. It takes from the start-up modules only names that 1.4.0
// has too, so a page still running an older version that fetches it after an update can open it as well.
import { h, sheet, nodes } from './util.js';
import { VERSION } from './version.js';

export const NOTES = [
  {
    version: '1.9.1', date: '2027-01-01', big: false,
    fixed: [
      'A small repair behind the scenes. Nothing you use looks or works differently.',
    ],
  },
  {
    version: '1.9.0', date: '2026-12-31', big: true,
    new: [
      'Vdex has its own icons, drawn for it in brass to match the Rolodex, in place of your device’s emoji. They follow your colour theme, in dark and light, and look the same on every phone and computer.',
      'Favourites: your own bar of shortcuts that stays on every page. Tap ☆ to add the page you are on, or open the menu ☰ → Favourites to choose pages, new things and single sections of Settings, and to put them in order. With cloud storage linked, your favourites are the same on all your devices.',
    ],
    fixed: [
      'The Rolodex no longer flickers or shows a dark line across its cards as it turns.',
    ],
  },
  {
    version: '1.8.3', date: '2026-12-26', big: false,
    fixed: [
      'With Vdex open in two windows, closing or hiding one just as the other saves could, very rarely, make it forget your cloud storage sign-in. It no longer does.',
    ],
  },
  {
    version: '1.8.2', date: '2026-12-26', big: false,
    fixed: [
      'With a PIN and years of bookings, Vdex had no room to keep the encrypted copy of your data, so the data stayed on the device unencrypted. The encrypted copy now takes far less room, so about twice as much fits. Vdex still tells you if it ever runs out.',
      'With more than 200 items, the Equipment page stays where you were when something changes.',
    ],
  },
  {
    version: '1.8.1', date: '2026-12-24', big: false,
    changed: [
      'Vdex is quicker with a lot in it: the search, the Equipment and Money pages and the pipeline open sooner, and Vdex no longer pauses for a moment after a change when your calendar feed is on.',
      'Updates arrive faster and use less data: after this one, Vdex fetches only the files that changed.',
      'The copy of your data in your linked storage is about 40% smaller, so it uploads sooner. It holds the same data, and a backup you save yourself is as before.',
    ],
    fixed: [
      'If some of Vdex’s files did not arrive while it was starting, it now tries once more instead of staying on an empty screen.',
      'With hundreds of contacts, the Contacts page opens faster and stays where you were reading when something changes.',
    ],
  },
  {
    version: '1.8.0', date: '2026-12-18', big: true,
    new: [
      'Crew is now Contacts: your crew and your clients in one place. Each contact is Crew, Client, or both, for the director who also hires you. The chips at the top show All, Crew or Clients, and the department and role chips still work within your crew.',
      'Clients have a job title, a company, a billing address and a VAT or tax number. The address and number are printed under the client’s name on your quotes and invoices.',
      'Crew teams and companies: name a group of crew, such as your wedding crew, and add the whole team to a booking in one tap. A company holds the client contacts who work there, and its own billing details.',
      'On a booking, pick the client from your Contacts or type a name as before. A new name can be saved as a company or a client as you type it.',
      'Stakeholders can be picked from your client contacts, and one tap saves someone you typed on a booking as a contact at the booking’s company.',
      'The client names already on your bookings can be turned into companies or clients with one tap: Contacts → Clients → From your bookings, or ＋ Save to Contacts on the booking.',
    ],
    changed: [
      'Your bookings keep their client names exactly as they were typed, on quotes, invoices, call sheets, the calendar and the Budget page. Nothing to redo.',
    ],
  },
  {
    version: '1.7.15', date: '2026-12-14', big: true,
    new: [
      'Crew links: someone who opens your “Share with crew” link without Vdex is now offered to install Vdex first, and the shoot then opens in the app. On Android, in Chrome or Edge it is one tap; on an iPhone or iPad the page shows the Add to Home Screen steps and a Copy link button, to paste under Add from a link; on a computer it also offers the desktop app.',
      'Anyone who would rather not install taps “Just view it in the browser” and sees the page as before. Their phone or computer remembers that for later crew links, and the page keeps an Install Vdex instead button.',
      'People who already use Vdex in that browser, or open the link in the installed app, see the shoot straight away. The link still holds everything itself: nothing about it is sent to a server.',
    ],
    fixed: ['Linking two devices (timecode notes and the prompter remote): a link made again straight after ending one is no longer cut off by the old one.'],
  },
  {
    version: '1.7.14', date: '2026-12-14', big: true,
    changed: [
      'The sections on the Rolodex, the dial at the top, are now in alphabetical order: Bookings, Budget, Crew, Equipment, Field, Insurance, Me, Settings, TC Notes and Venues. Nothing in them has changed, and Vdex still opens on the section you had open last.',
      'The tour and the list of tutorials follow the same order.',
    ],
    fixed: [
      'Timecode notes: the Script tab says “1 mark”, not “1 marks”.',
    ],
  },
  {
    version: '1.7.13', date: '2026-12-14', big: true,
    new: [
      'Budget: a new section on the drum that adds up your business for this month, a tax year or all time. It comes with a licence, and you can use it during the free trial.',
      'Earned is what clients actually paid you, on the day the payment arrived, without the VAT or sales tax you charged them. Beside it: what is invoiced and unpaid, what is overdue, and what is quoted and waiting.',
      'Costs are each job’s actual costs plus business costs not tied to a job: tap + Cost and pick a category. 📷 Receipt photo keeps a smaller copy on this device only; it is never synced or put in a backup.',
      'Set aside for tax uses the rate you type in More → Budget settings (and a second one, such as National Insurance or self-employment tax). Vdex never works out what your rate should be: ask your accountant or tax office.',
      'Gear to save for: a wish list with prices, priorities and buy-by dates, and what to put aside each month. Bought it puts the item in Equipment with its price and date.',
      'Regular and yearly costs (subscriptions, servicing, insurance) with what to put aside each month, mileage with More → Log a journey, profit by month, your most and least profitable jobs, and a Year in review with a spreadsheet for your accountant.',
      'Gentle warnings when a category reaches 80% of its monthly limit or a regular cost goes up. You can put each one away.',
    ],
  },
  {
    version: '1.7.12', date: '2026-12-11', big: true,
    new: [
      'Colour palettes: settle the look of a film scene by scene. Open a booking’s 🎨 Colour palettes (in Production, under the Shot list, and under the shot list on the Stripboard & shot list page), tap ＋ New palette… and build it on a colour wheel.',
      'Seven colour schemes: monochromatic, analogous, complementary, split-complementary, triadic, tetradic and square. Tap a dot on the wheel, then tap where it should go: a new hue turns the whole scheme, a lighter or darker ring moves only that colour. Choose the painter’s wheel (for sets, wardrobe and props) or the screen wheel (for light and the grade), and how strong the colours are: vivid, natural, muted or faded.',
      'Or start from a look: thirty of them in five sets (Classic, Genre, Time of day, Mood and Era), such as Orange and teal, Golden hour, Thriller, Blue hour and Bleach bypass. A look is only a start: everything can still be changed.',
      '★ Keep vivid holds one colour at full strength while the rest are muted, like one red coat in a faded street. ⧉ Save as a copy makes a variation of a palette, and ⧉ Copy from another booking… brings one over from another shoot.',
      'Give a palette to scenes with 🎬 Scenes…, all at once or set by set, or choose it in a scene’s own form. The scene’s strip on the stripboard then carries its colours along its lower edge, the shot list shows them beside the scene, and the printed board lists them. The colour script shows every scene’s palette in story order, so you can see how the colour moves through the film.',
      '⧉ Copy colours copies a palette’s colour codes as text and 🖼 Save picture saves it as a picture, to send to wardrobe, the art department or the colourist. Both include the palette’s note.',
      'A crew link can carry the scenes’ palettes: Share with crew has a new tick, “Colour palettes of the scenes: names and colours (no notes)”. Crew see each scene’s colours on their page, and Add to my Vdex brings the palettes into their own copy of the shoot. A crew link never carries a palette’s note.',
      'The call sheet can show them too: in Edit sheet, tick Colours beside Scenes. It is off until you switch it on.',
    ],
    changed: [
      'Palettes sync between your devices with a time of their own, like the stripboard, so a palette made on your phone is not lost when you change the same booking on your laptop before they have synced.',
    ],
  },
  {
    version: '1.7.11', date: '2026-12-11', big: false,
    changed: [
      'Check for updates has a button of its own: Settings → General → About & Licence → Updates, right under the version and above the licence, shows whether Vdex is up to date, with a big “🔄 Check for updates” button.',
    ],
  },
  {
    version: '1.7.10', date: '2026-12-08', big: true,
    new: [
      'Outside calendars: see your Google, Outlook or iCloud calendars on Vdex’s calendar. Bookings → ⋯ More → 📅 Outside calendars → ＋ Add a calendar, and paste the calendar’s private link (Google: Settings → the calendar → “Secret address in iCal format”; the sheet shows how for Outlook and iCloud). Add as many as you like; any calendar with an .ics or webcal:// link works.',
      'Their events show in every view (Month, 2 weeks, Week, 3 days and Day) as grey “busy” blocks, each calendar in a colour you choose. Tap one to see it, and “＋ Make a booking from this” starts a booking with its title, dates, times, place and notes.',
      'A booking that overlaps one of them says so: “⚠ Clashes with: …” on the booking’s page, and in the booking form as soon as you pick the dates.',
      'On the iPhone app you can also show the calendars already on the phone, with nothing to paste.',
      'Vdex reads them again every 15 minutes while it is open, and when you come back to it; ↻ Refresh now reads them at once. Each one can be switched off, renamed, recoloured or removed. Vdex never changes them.',
    ],
    changed: [
      'A calendar’s private link is like a password to it: Vdex keeps it on your device only, never in a team’s data, a backup or a feedback email. On the website and the Android app, Vdex’s server fetches the calendar and passes it straight to your device, keeping nothing; the desktop and iPhone apps fetch it themselves.',
    ],
  },
  {
    version: '1.7.9', date: '2026-12-08', big: false,
    changed: [
      'Google Drive stays signed in: connect once more and Vdex renews the connection itself.',
    ],
  },
  {
    version: '1.7.8', date: '2026-12-07', big: true,
    new: [
      'Paste a date: when someone sends you a rough date (“Are you free Saturday 12th Dec for a wedding, 2pm till 10pm?”), copy their message and use Bookings → ⋯ More → 📋 Paste a date. Vdex says how it reads it (“Sat 12 Dec 2026 · 14:00–22:00”), warns if you are already booked then or if a date like 3/4 could be either way round (one tap swaps it), and Make a booking opens a new booking with the date and times filled in and the rest of the message in its notes. It reads days and months in words or numbers, ranges (15–17 Dec), weekdays (next Friday, tomorrow) and times (9am–5pm, 9 to 5, noon, morning).',
      'Paste a whole schedule: several dated lines (“Dec 9: [CREW CALL] and [SHOOT] 261112_CORP_Podcast”, under headings) become a list of bookings to tick. The shoots are ticked, meetings and events are not, what Vdex already has is marked, and the same project on days in a row is one booking. Add them all in one go, with Undo.',
      'The booking form has 📋 Paste date & time beside the start date: it fills in the date and times only.',
      'Text shared into Vdex from another app that has a date in it offers 📅 New booking from this date.',
      'Copy dates & times: a booking’s ⋯ More copies its days and times as text (“Wed 9 Dec 2026, 07:30–17:00”, with the title above and any edit days below), ready to paste into a message.',
    ],
  },
  {
    version: '1.7.7', date: '2026-12-07', big: false,
    changed: [
      'Crew: a person’s emergency contact is now a button of its own, a full row under Call, Text and Email, that calls them (“🆘 Emergency: Sam Lee, partner”). A name with no phone shows as a line.',
    ],
  },
  {
    version: '1.7.6', date: '2026-12-07', big: true,
    new: [
      'Crew cards can hold an emergency contact: who to call if something happens to someone on a job, and their phone. The card shows it with a Call button, and on a booking’s People each person with one gets a small 🆘 button. It stays yours: it is never on a call sheet, a crew link, a shared contact card or a team’s crew.',
    ],
    changed: [
      'The stripboard’s and the call sheet’s tools are in ⋯ More at the top right, instead of rows of buttons. On the stripboard, Scenes from a script and ＋ Scene stay on the page; More has add a banner, add a day, spread over the days, group unscheduled by location, the cast list and print the board. On the call sheet, Print and Email crew stay on the page; More has Save PDF, Share, Web page, Copy text and Mark as sent.',
    ],
  },
  {
    version: '1.7.5', date: '2026-12-07', big: false,
    changed: [
      'A booking’s page is in five groups, each under a small heading: Production (call sheet, stripboard, shot list, notes), People & places (people, venue), Gear & media (equipment, media and backups), Delivery (deliverables, music and stock licences) and Business (hours, and the workflow, budget, quote and invoice). Each part still folds away, and Vdex still remembers which you keep open.',
    ],
  },
  {
    version: '1.7.4', date: '2026-12-06', big: true,
    changed: [
      'A booking’s page is calmer. Below the project card, each part (hours, call sheet, stripboard, shot list, workflow, venue, people, equipment, media, deliverables, licences, notes) is folded away with a one-line summary; tap one to open it. Vdex remembers which you keep open.',
      'The booking’s tools are in ⋯ More beside Edit: share with crew, add to calendar, email, hours and statistics, gear list, save as kit or template, and the equipment page.',
      'The weather sits in a thin bar above the project card. Tap it for the full forecast.',
    ],
  },
  {
    version: '1.7.3', date: '2026-12-05', big: true,
    new: [
      'On your phone, press and hold anything for three seconds to delete it, as bookings already worked: people, equipment and kits, venues, policies, timecode logs and notes, and inside a booking its deliverables, hires, rentals, shots, cards and drives, licences, checklist items you added, scenes, budget lines, payments and logged hours. Vdex asks “Are you sure?” first. The Delete buttons are still there.',
    ],
  },
  {
    version: '1.7.2', date: '2026-12-05', big: true,
    new: [
      'Field tools → Sun: a chip for each of the day’s times under the graph (first light, sunrise, golden hour, solar noon, sunset, blue hour, last light). Tap one to show it on the graph or hide it; your choice is remembered on this device.',
    ],
    changed: [
      'Timecode notes is cleaner too: the Guide, Link device and the Prompter are under ⋯ More, beside + New log. A linked laptop still shows on the page.',
      'Calendar & email: two-way sync with Outlook / Microsoft 365 is not offered for now. An account already connected keeps working.',
    ],
    fixed: [
      'Calendar & email no longer shows the word “false” at the bottom on a computer or phone without a calendar of its own.',
    ],
  },
  {
    version: '1.7.1', date: '2026-12-05', big: true,
    changed: [
      'Bookings, Equipment and Crew are cleaner: their tools are under ⋯ More, beside + New or + Add. Each has a line saying what it does.',
      'Bookings → More: From template, Pipeline, Call sheets, Money, Hours & statistics, Calendar & email and Add from a link.',
      'Equipment → More: Gear list…, Import…, Share…, Add from a link and Asset register (CSV). Crew → More: Add from a link.',
    ],
  },
  {
    version: '1.7.0', date: '2026-12-04', big: true,
    new: [
      'The calendar has five views: Month, 2 weeks, Week, 3 days and Day. Swipe, or use ‹ ›, to move by the view; Today comes back to today. The view you pick is kept on this device.',
      '3 days and Day lay your bookings on the hours of the day, from 07:00 to 19:00, widened to fit an early call or a late wrap; an overnight shoot runs on into the next morning (+1).',
      'Golden hour and the hours after sunset are shaded on 3 days and Day, at the venue of that day’s shoot or your saved location.',
      'Chips under the calendar show all days, only shoot days or only edit days.',
      'Gear lists to print and tick off: an Out box on the left and an In box on the right of every line, grouped by category, with lines for what is added on the day and “Packed by” and “Checked in by” with a name and a date.',
      'Make a gear list from a booking (Gear list, in its Equipment), from any kit (🖨 on the kit), or build one on the Equipment page from whole kits, single items or the whole inventory, with a title and a date.',
      'Print it, save it as a PDF or as a spreadsheet. Serial numbers when you tick them; values never. The paper follows your region: US Letter in the United States and the other Letter countries, A4 elsewhere.',
    ],
  },
  {
    version: '1.6.1', date: '2026-12-04', big: false,
    fixed: [
      'A tap, click or press is no longer lost when the page is drawn again at that moment (when a sync or a change from another device arrives): the page waits until you let go.',
      'On a phone or tablet, the page is drawn again after your tap, not just before it, so the tap lands on what was under your finger.',
      'A box whose text you selected to type over keeps the selection when the page is drawn again, so what you type replaces it.',
    ],
  },
  {
    version: '1.6.0', date: '2026-12-02', big: true,
    new: [
      'The teleprompter is run by three buttons at its top: Edit, Prompt and Controls. Beside them: how many words there are and how long they take at your speed, the camera’s timecode, the shortcuts (?) and full screen.',
      'Edit: the whole script as text, a line for each paragraph, to change on set. Start a line with § to make it a chapter. Lines you don’t change, or only move, keep their notes and ⚑ marks; on a line you change, a note stays on its words wherever they still are, and keeps its quote if they are gone. It is saved when you go back to Prompt, and when the phone locks or you switch apps.',
      'Chapters: { and } jump between them, and ≡ on the prompter shows an outline of chapters, headings and lines to jump to.',
      'Controls: everything about the screen under four tabs (Essentials, Look, Script, Controls), with a search, and ☆ to pin what you use to the top.',
      'Looks: High contrast, Soft night, Paper and Broadcast, or your own background, text colour, font, weight, alignment, spacing and text effect.',
      'The reading line: pointers on the left, the right or both sides, as an arrow, chevron, dot or bar, in any colour and size.',
      'Teach a foot pedal, a clicker or a gamepad any action: tap Learn and press its button.',
      'Speed presets on keys 1 to 5, a target time that sets the speed to finish in it, a smooth glide between speeds, a pause at each paragraph if you want one, and the time read and left on screen.',
      'Voice commands while the script plays, after the word “prompter”: pause, faster, slower, next paragraph, previous paragraph, next chapter, back to top, bigger, smaller, mirror. Where voice-follow works: Chrome, Edge, Safari and the Android app.',
      'Import options: take Markdown symbols off, and join lines a PDF broke mid-sentence.',
    ],
    changed: [
      'The settings that were on a log’s Prompter view, and behind ⚙ in the prompter, are now in the prompter’s Controls (☰ Controls at its top). The Prompter view keeps Open the prompter, Prompt on a linked device, Second screen and the takes.',
      'The prompter’s buttons are a floating bar: Roll, play, a paragraph back and on, ⚑, voice, the speed, the text size, the outline, mirror and Edit. They can be turned off in Controls.',
      'Page Up and Page Down move a paragraph. F still marks the line; Shift F is full screen, M mirrors, E edits.',
      'You can choose which ways of driving the prompter are on: keyboard, mouse wheel, the floating bar, pedals and gamepads, a phone remote, voice.',
    ],
  },
  {
    version: '1.5.2', date: '2026-11-30', big: false,
    new: [
      'What’s new: these notes, in Settings → General → About & Licence. After a big update they open by themselves the first time Vdex starts; the setting there turns that off.',
    ],
  },
  {
    version: '1.5.1', date: '2026-11-26', big: false,
    new: [
      'Report a problem or send feedback: its own button at the top of Settings. Your email app opens a message to support@crowmade.app with your Vdex version and device already in it, and nothing from your bookings, crew, kit or notes. Nothing is sent until you send it.',
    ],
  },
  {
    version: '1.5.0', date: '2026-11-26', big: true,
    new: [
      'A teleprompter in TC Notes: a log’s script full screen for the talent, white on black, at the speed you set, mirrored for a beam-splitter rig or upside down.',
      'Scripts from PDF, Final Draft or a VIDEO | AUDIO table, as well as Word and Fountain: choose the file, share it to Vdex, drop it on the page on a computer, or paste the text. From Word and Final Draft, bold and underlined words stay, to show what to stress.',
      'Voice-follow: the script follows the talent’s voice instead of a set speed (off until you turn it on), in Chrome, Edge, Safari and the Android app; not yet in the iPhone app or the desktop app.',
      'Takes from the prompter: Roll and Cut log each take with its length, rate it Good or No good, mark a line, or start a pickup from any line.',
      'Drive the prompter from a linked phone, or show it on a second screen with this device as its remote.',
      'Markers for the edit from a log’s notes and takes: DaVinci Resolve, Premiere Pro, Final Cut Pro and Avid.',
    ],
    changed: [
      'The terms of service and the privacy policy say how the teleprompter and voice-follow work (25 November 2026), so Vdex asks you to agree once more.',
      'Quotes and invoices made from now on round each line to the cent, so every line, the total and the Pay buttons add up. Ones made before keep the figures they went out with.',
      'A quote or invoice deleted on a device still running 1.4.0 can come back once another device has updated. Delete it again on an updated device and it stays deleted everywhere.',
    ],
    fixed: [
      { area: 'Syncing between your devices', items: [
        'Vdex reads what is in your storage and merges it before it saves, so one device never writes over what another saved.',
        'Work done after a restore, or on a device whose clock is wrong, is no longer undone at the next sync.',
        'Something deleted on one device while it was changed on another no longer leaves the two disagreeing.',
        'Two devices no longer upload everything again at every sync.',
        'Vdex looks for changes when it comes to the front, when the connection returns and every five minutes, and tries a failed sync again.',
        'Erase all data with Vdex open in a second window really erases.',
        'WebDAV passwords with accented letters work, and a wrong one is no longer sent twice each time.',
      ] },
      { area: 'Calendar', items: [
        'Overnight shoots and edit days end the next morning in every calendar.',
        'Changing an event in your calendar no longer writes a made-up finish time back to the booking.',
        'Vdex open in two windows no longer makes two events for each booking.',
      ] },
      { area: 'Bookings and call sheets', items: [
        'What you are typing survives the page being redrawn after a sync.',
        'A call sheet’s schedule lines move with the shoot’s dates, and a sent call sheet no longer says it changed when it did not.',
        'An end date before the start date is caught on its box.',
        'Long names and links wrap on a phone.',
      ] },
      { area: 'Quotes, invoices and payments', items: [
        'Lines from the booking, from hours logged or from the quote are no longer added twice, and a line you changed by hand stays as you left it.',
        'Payments take cents, and on quotes and invoices made from now on the subtotal, tax, total, balance and Pay buttons always agree.',
        'A payment link sent under 1.4.0 in CA$, AU$, EUR or GBP asks for that currency, not US dollars.',
        'The PDF keeps line breaks and writes every listed currency.',
      ] },
      { area: 'TC Notes and field tools', items: [
        'A note being typed keeps its text and cursor when the page is drawn again, and a stamp stays with the note it was taken for.',
        'A new frame rate keeps every note at its moment; notes taken before a sync are exported as unsynced.',
        'Syncing while the camera records counts that take, and a take the prompter rolled before the sync stays one take.',
        'The camera and microphone are let go when you leave a tool.',
      ] },
      { area: 'Kit, crew and venues', items: [
        'Importing a kit list: two rows of one name make two items, and totals are not taken for items.',
        'Service dates count by the month, and costs take pennies.',
      ] },
      { area: 'The lock, updates and the screen', items: [
        'A page the browser brings back comes back locked.',
        'The update and licence bars stay behind the lock screen and under sheets.',
        'An update check that failed is made again when the connection is back.',
        'Settings and every page fit a narrow phone at Large and Extra large text, in wider fonts too.',
      ] },
    ],
  },
];

const SEEN = 'vdex-seen-version'; // the version this device last started
const AUTO = 'vdex-whats-new';    // 'off': the notes never open by themselves
const BEFORE = '1.4.0';           // a device that has used Vdex but kept no SEEN has seen no notes: it counts as coming from 1.4.0
const LS = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } } };

export const autoOpen = () => LS.get(AUTO) !== 'off';
// Every box for the setting on screen (the sheet's and Settings') follows, so none shows the old state.
export const setAutoOpen = on => { LS.set(AUTO, on ? null : 'off'); document.querySelectorAll('input[data-wn-auto]').forEach(i => { i.checked = on; }); };
// -1, 0 or 1, by the numbers of the version (1.10.0 is after 1.9.2).
export const compare = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; } return 0; };
// The notes of the versions after `seen`, up to this one.
export const missedSince = seen => NOTES.filter(n => compare(n.version, seen) > 0 && compare(n.version, VERSION) <= 0);

const day = iso => { const d = new Date(iso + 'T12:00:00'); return Number.isNaN(+d) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); };
const list = items => h('ul', { class: 'wn-list' }, items.map(t => h('li', null, t)));
function release(n) {
  const fixed = n.fixed || [];
  return h('section', { class: 'wn-release' },
    h('h3', null, `Vdex ${n.version}`, h('span', { class: 'small muted wn-date' }, ` · ${day(n.date)}`)),
    n.new && n.new.length ? [h('h4', null, 'New'), list(n.new)] : null,
    n.changed && n.changed.length ? [h('h4', null, 'Changed'), list(n.changed)] : null,
    fixed.length ? [h('h4', null, 'Fixed'), ...fixed.map(f => (typeof f === 'string' ? list([f]) : [h('p', { class: 'wn-area' }, h('b', null, f.area)), list(f.items)]))] : null);
}
const toggle = () => h('label', { class: 'check wn-auto' }, h('input', { type: 'checkbox', 'data-wn-auto': '', checked: autoOpen(), onchange: e => setAutoOpen(e.target.checked) }), 'Show what’s new by itself after a big update');

// The sheet. since: the version this device ran before (the notes after it are shown, with a way to see the rest);
// without it, every version's notes.
export function openWhatsNew({ since = null, onClose } = {}) {
  const missed = since ? missedSince(since) : NOTES, body = h('div', { class: 'stack wn-body' });
  const draw = all => body.replaceChildren(...nodes(
    since && !all ? h('p', { class: 'small muted' }, missed.length > 1 ? `Vdex has been updated to ${VERSION}. Here is what came since ${since}.` : `Vdex has been updated to ${VERSION}.`) : null,
    ...(all ? NOTES : missed).map(release),
    since && !all && missed.length < NOTES.length ? h('button', { class: 'btn ghost small wn-all', type: 'button', onclick: () => { draw(true); const first = body.querySelectorAll('.wn-release h3')[missed.length]; if (first) { first.tabIndex = -1; first.focus(); } } }, 'Earlier versions') : null, // (the focus goes to the first version it adds, not to the top of the page)
    toggle()));
  draw(!since);
  return sheet(since ? `What’s new in Vdex ${VERSION}` : 'What’s new in Vdex', body, { onClose });
}

// After the start (js/app.js): opens the notes once when a big update has come since this device last started Vdex.
// first: this is the first start on this device (the set-up walkthrough is about to run), so nothing opens. The version
// is kept as seen once the notes have opened, or were not needed; if the screen stays busy (a sheet, the lock, a
// walkthrough) for a minute, they open at the next start instead.
export async function afterStart({ first = false } = {}) {
  const seen = LS.get(SEEN) || (first ? VERSION : BEFORE);
  if (first || compare(seen, VERSION) >= 0) return LS.set(SEEN, VERSION);
  const missed = missedSince(seen);
  if (!autoOpen() || !missed.some(n => n.big)) return LS.set(SEEN, VERSION);
  const busy = () => !!document.querySelector('.sheet-back, .tour, .prompter, body > .lock, body > .terms-gate') || document.body.classList.contains('menu-open') || document.body.classList.contains('search-open') || document.hidden;
  for (let i = 0; i < 60 && busy(); i++) await new Promise(r => setTimeout(r, 1000));
  if (busy()) return; // tried again at the next start
  LS.set(SEEN, VERSION);
  openWhatsNew({ since: seen });
}
