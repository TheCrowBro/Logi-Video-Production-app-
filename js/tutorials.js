// Page tutorials: Tutorial for this page, in the menu, runs a short walkthrough of whatever is on screen, highlighting each box
// with a one-line description. Steps whose box is not on screen (an empty list, a hidden tool) are skipped, so the
// same tutorial fits a fresh install and a full one. "Other pages…" opens any page's tutorial from anywhere.
import { h, sheet, toast, ymd, todayISO, uid } from './util.js';
import { icon } from './icons.js';
import { runTour, startTour, resumeTourAt, tourSeen } from './tour.js';
import * as store from './store.js';
import * as lock from './lock.js';
import * as providers from './providers.js';
import { connectCalendar, phoneLink } from './calendar.js';
import * as CAL from './calendar.js';
import * as native from './native.js';
import { offer as licenceOffer } from './licence.js';

const T = (title, text, ...rest) => { const opts = rest.length && typeof rest[rest.length - 1] === 'object' ? rest.pop() : {}; return { title, text, target: rest, ...opts }; };
const tab = n => () => { const b = document.querySelector(`.tc-views button:nth-child(${n})`); if (b) b.click(); };
const topSheet = () => { const all = document.querySelectorAll('.sheet'); return all[all.length - 1] || document; };
const wait = ms => new Promise(r => setTimeout(r, ms));
// A card with no box to point at: a short read between the highlighted steps.
const C = (title, text) => ({ title, text, target: null });
const clickQ = sel => { const el = document.querySelector(sel); if (el) { el.click(); return true; } return false; };
const closeSheet = () => { const all = document.querySelectorAll('.sheet'); const top = all[all.length - 1]; if (top) top.querySelector('.sheet-tools button:last-child')?.click(); };
const closeSheets = async () => { for (let i = 0; i < 4 && document.querySelector('.sheet'); i++) { closeSheet(); await wait(120); } };
const toLogs = async () => { await closeSheets(); if (document.querySelector('.tc-log-head')) clickQ('.tc-log-head .btn.ghost.small'); };
const openPractice = async () => { await closeSheets(); const m = await import('./pages/tcnotes.js'); m.openPracticeLog(); await wait(300); };
const openSyncSheet = async () => { await closeSheets(); await wait(100); clickQ('.tc-head .card-row .btn'); };
// A fold on the booking's page opened, for a step that points inside it.
const openTw = k => () => { const d = document.getElementById('bk-' + k); if (d) d.open = true; };
const openWork = openTw('work');
// One of the booking's tools, chosen from its More menu.
// A word to show the search with: the first word of the first booking's title, else of a crew member's or an item's
// name, so the step about results shows real ones. '' on an empty Vdex, where the panel says there is nothing to search yet.
const searchWord = () => { for (const t of [...store.db.bookings.map(b => b && b.title), ...store.db.crew.map(c => c && c.name), ...store.db.gear.map(g => g && g.name)]) { const w = String(t || '').split(/\s+/).map(x => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).find(Boolean); if (w) return w; } return ''; };
const openLinkSheet = async () => { await closeSheets(); await wait(100); clickQ('.tc-log-head .actions button:nth-child(1)'); };
const openExportSheet = async () => { await closeSheets(); await wait(100); clickQ('.tc-log-head .actions button:nth-child(2)'); };
const backToNotes = async () => { await closeSheets(); tab(1)(); };
// The prompter's slide-out controls, out (true) or away (false), for the steps that point into or past them.
const prPanel = open => async () => { const p = document.querySelector('.prompter .pr-panel'); if (p && p.classList.contains('open') !== open) { document.querySelector('.prompter .pr-settings')?.click(); await wait(300); } };
// The controls out, on one of their icons with one of its twirl-downs open, for a step that points into it.
const prShow = (tab, twirl) => async () => { await prPanel(true)(); document.querySelector('.prompter .pr-panel .pr-prefs')?.show?.(tab, twirl); await wait(150); };
// The open log's notes, script or prompter, on a phone or a wide screen alike.
const view = v => async () => { const m = await import('./pages/tcnotes.js'); m.showView(v); await wait(250); };

// The words of a step or a guide with the marks they name drawn as the buttons themselves are. A mark before the name
// of its button is only a picture; one that stands alone is said by its name to a screen reader.
const SIGNS = { '＋': ['plus', 'Add'], '✎': ['edit', 'the pencil'], '☰': ['menu', 'the menu button'], '⚑': ['flag', 'the flag'], '⋯': ['more', 'More'], '▲': ['up', 'Up'], '▼': ['down', 'Down'], '⚙': ['settings', 'the settings button'], '▶': ['play', 'Play'], '■': ['stop', 'Cut'], '✅': ['done', 'Done'], '🔗': ['link', 'the link button'], '⏺': ['stamp', 'Mark'], '✕': ['close', 'the cross'], '📖': ['book', 'the book'], '☆': ['star-off', 'the star'], '★': ['star', 'the star'], '›': ['next', 'Next'], '‹': ['back', 'Back'], '⚖': ['spread', 'Spread'], '↕': ['sort', 'Group'], '🖨': ['print', 'the printer'], '📍': ['venues', 'the map pin'], '●': ['roll', 'Roll'], '📜': ['prompter', 'Prompter'], '⛶': ['full', 'Full screen'], '🔒': ['lock', 'the padlock'], '👥': ['people', 'People'], '🔧': ['service', 'the spanner'], '📋': ['clipboard', 'the clipboard'], '⇋': ['mirror', 'Mirror'], '🎙': ['mic', 'the microphone'], '⊞': ['open-all', 'Expand all'], '⊟': ['close-all', 'Collapse all'], '≡': ['list', 'Outline'], '🖥': ['screen', 'the screen'], '💰': ['money', 'Money'] };
const SIGN = new RegExp(`(${Object.keys(SIGNS).join('|')})(?! › )`, 'u');
const drawn = text => (typeof text !== 'string' ? text : text.split(SIGN).map((part, i, all) => {
  if (!(i % 2)) return part;
  const [name, say] = SIGNS[part], svg = icon(name);
  return /^ \p{Lu}/u.test(all[i + 1]) ? svg : h('span', { role: 'img', 'aria-label': say }, svg);
}));
const run = (steps, opts) => runTour(steps.map(s => ({ ...s, text: drawn(s.text) })), opts);

/* ------------------------------- setting up ------------------------------- */
// The first-run walkthrough does things as well as pointing: cards with a form save on Next, the calendar card
// connects, and two sample people are added to try the Contacts page on. Settings → General → About & Licence runs it again.
const SAMPLES = [
  { id: 'sample-talent', name: 'Sample talent', role: 'Talent', phone: '+1 555 0101', email: 'talent@example.com', rate: 300, rateUnit: 'day', notes: 'Added by the set-up walkthrough to show how the Contacts page works. Remove when you like: ✎ then Delete.', sample: true },
  { id: 'sample-crew', name: 'Sample crew member', role: 'Camera Operator', phone: '+1 555 0102', email: 'crew@example.com', rate: 450, rateUnit: 'day', notes: 'Added by the set-up walkthrough to show how the Contacts page works. Remove when you like: ✎ then Delete.', sample: true },
];
const addSamples = () => { if (!store.canChangeQuietly()) return; for (const x of SAMPLES) if (!store.byId('crew', x.id)) store.upsert('crew', x); }; // none while Vdex is read-only
const removeSamples = () => { for (const x of SAMPLES) if (store.byId('crew', x.id)) store.remove('crew', x.id); };
const samplesPresent = () => SAMPLES.some(x => store.byId('crew', x.id));
// A card with fields of the profile: what is typed is saved when the card is left with Next (or Enter). While Vdex is
// read-only the fields show what is stored and take nothing, so nothing typed is refused afterwards.
const profileStep = (title, text, fields) => {
  let box = null, ro = false;
  const input = ([label, key, type = 'text', extra = {}]) => h('label', { class: 'tour-field' }, h('span', null, label), h('input', { type, value: store.db.profile[key] || '', 'data-key': key, 'aria-label': label, autocomplete: 'off', disabled: ro, ...extra }));
  return { title, text, target: null,
    body: () => { ro = !store.canChangeQuietly(); box = h('div', { class: 'tour-fields' }, ...fields.map(input), ro ? h('p', { class: 'small muted' }, 'Vdex is read-only: your details can be changed again with a licence.') : ''); return box; },
    onNext: () => { if (!box || ro) return; const p = store.db.profile, patch = {}; box.querySelectorAll('input[data-key]').forEach(i => { const v = i.value.trim(); if ((p[i.dataset.key] || '') !== v) patch[i.dataset.key] = v; }); if (Object.keys(patch).length) store.update(d => { d.profile = { ...d.profile, ...patch, updatedAt: Date.now() }; }); } };
};
const revealSetting = title => async () => { await closeSheets(); const m = await import('./pages/settings.js'); m.reveal(title); };
// The calendar card: connect Google (Outlook while its choice is shown: calendar.js) from the card itself (a sign-in has to start from a tap), with the
// licence note for the live feed when this device has no licence. Next skips it; Settings → Calendar & email later.
const calendarStep = () => {
  const paid = store.isPaid();
  const text = `Two-way sync keeps a “Vdex bookings” calendar in your Google account${native.calendar.available() ? ', or in this phone’s own Calendar app' : ''}: bookings go there, and changes made there come back. Connect now, or tap Next to skip this and do it later under Settings → Calendar & email. Apple Calendar and other apps take a calendar file (Export once) or follow the live feed${paid ? '.' : ', which keeps a file in your cloud storage. Cloud storage comes with a Vdex licence' + (native.isApp || !licenceOffer().price ? (licenceOffer().buy ? ' (for up to 3 of your devices): Buy and Sign in are under Settings → General → About & Licence.' : ': sign in under Settings → General → About & Licence.') : ` (${licenceOffer().price}, for up to 3 of your devices): Buy and Sign in are under Settings → General → About & Licence.`)}`;
  const choice = (ctx, svc, name) => {
    const on = svc === 'apple' || providers.signIn.available(svc === 'google' ? 'google-calendar' : svc);
    return h('div', { class: 'card-row' },
      h('div', { class: 'grow' }, h('strong', null, name), !on && h('div', { class: 'small muted' }, `Not ready yet: sign-in for ${name} is still being set up for this copy of Vdex.`)),
      h('button', { class: 'btn primary small', type: 'button', disabled: !on, 'aria-label': `Connect ${name}`, onclick: async e => {
        e.target.disabled = true; e.target.textContent = 'Connecting…';
        if (svc === 'microsoft') resumeTourAt(ctx.index); // Microsoft signs in on its own page and comes back: carry on here
        try { await connectCalendar(svc); toast(`${name} connected`); } catch (err) { toast(err.message || 'Could not connect'); }
        resumeTourAt(null); ctx.refresh();
      } }, 'Connect'));
  };
  return { title: 'Your calendar', text, target: ['#page details[data-s="Calendar & email"]'], go: 'settings', before: revealSetting('Calendar & email'),
    body: ctx => { const cs = store.db.calSync || {};
      const pl = native.calendar.available() && phoneLink();
      return cs.provider && cs.provider !== 'apple' ? h('p', { class: 'status-line', 'data-state': 'synced' }, `${cs.provider === 'google' ? 'Google Calendar' : 'Outlook / Microsoft 365'} is connected. Sync now and Disconnect are under Settings → Calendar & email.`)
        : h('div', { class: 'stack tour-cal' }, pl ? h('p', { class: 'status-line', 'data-state': 'synced' }, 'This phone’s calendar is connected.') : native.calendar.available() && choice(ctx, 'apple', 'This phone’s calendar'), choice(ctx, 'google', 'Google Calendar'), (CAL.outlookSyncShown ? CAL.outlookSyncShown() : false) && choice(ctx, 'microsoft', 'Outlook / Microsoft 365')); },
    footer: !paid ? stop => h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { stop(); const m = await import('./pages/settings.js'); await m.openSettingsSection('About & Licence'); } }, 'Licence…') : null };
};
const setupSteps = () => [
  C('Welcome to Vdex', 'Your whole production in one deck: bookings, crew, kit, venues, insurance, field tools and timecode notes. This set-up takes about three minutes: a look at the deck, your details, your calendar, and two sample people to try things on. Next moves on, and Skip leaves at any point; Settings → General → About & Licence → Take the tour runs it again.'),
  C('Your PIN', (lock.enabled() ? (tourSeen() ? 'Vdex is locked with your PIN' : 'Vdex is locked with the PIN you just set') : 'Vdex locks with a PIN') + ', and your work and your sign-ins on this device are encrypted whenever it is locked, in the background or closed. A forgotten PIN cannot be recovered: the way back is to erase the device and restore from your cloud storage or a backup, so keep one of those current (a cloud copy and backup files need a licence). Settings → Security changes the PIN (' + lock.PIN_MIN + ' to ' + lock.PIN_MAX + ' digits), sets when it locks, adds fingerprint or face unlock, and has a switch to erase this device after 10 wrong PINs, which stays off unless you turn it on.'),
  T('The Rolodex', 'Spin it to move between sections: drag it, tap ▲ ▼, use the arrow keys, or scroll on it. It slides away as a page scrolls down and comes back as you scroll up.', '.binder', '#rolodex', { go: 'bookings' }),
  C('What is in the deck', 'The sections are in alphabetical order. Bookings holds the calendar and, for each shoot, the call sheet, the stripboard, the crew link, the hours, the quote and the invoice. Budget adds up what you earn, spend and keep. Contacts (your crew and clients), Equipment and Insurance are your lists, and Venues the places you shoot. Field has the sun, Polaris, white balance, noise and range tools. Me is your contact card. Settings has the rest, and TC Notes stamps notes with the camera’s timecode. On any page, the magnifier at the top searches everything you keep here, and the menu ☰ at the top right has Tutorial for this page: that page’s own walkthrough.'),
  profileStep('You', 'Your name and business go on call sheets, quotes and invoices, and on your contact card. Type them here and tap Next.', [['Full name', 'name'], ['Business name', 'business']]),
  profileStep('How clients reach you', 'Phone and email go on your documents and your contact card, and the crew link shows them to the people on your shoots.', [['Phone', 'phone', 'tel'], ['Email', 'email', 'email']]),
  profileStep('Your website', 'Your site, showreel or portfolio goes on the contact card with a QR code anyone can scan, and on your documents. A job title, where you are based and a short bio can be added later under Settings → General → Profile.', [['Website', 'website', 'text', { inputMode: 'url', placeholder: 'https://…' }]]),
  T('Where they live', 'Settings → General → Profile holds everything you just entered, and the Me section shows it as a contact card with a QR code.', '#page details[data-s="Profile"]', { go: 'settings', before: revealSetting('Profile') }),
  calendarStep(),
  T('Two sample people', 'Sample talent and Sample crew member were just added to your Contacts, so you can see how it works: a role, a day or hourly rate, phone and email, and the bookings they are on. A booking picks its crew from this list, and their rates price the quote.', '.crew-card[data-id="sample-talent"]', '.crew-card', { go: 'crew', before: addSamples }),
  T('Removing someone', 'Tap ✎ on a card to edit the person; Delete at the bottom of the form removes them, and Vdex asks once to be sure.', '.crew-card[data-id="sample-talent"] .icon-btn', '.crew-card .icon-btn'),
  { title: 'Keep the samples?', text: 'Sample talent and Sample crew member stay on the Contacts page until you remove them: ✎ then Delete, or the button here. That is the set-up done. Open the menu ☰ at the top right of any page and tap Tutorial for this page for its walkthrough, and Other pages… on its first card for any other.', target: null,
    body: ctx => h('div', { class: 'actions tour-done' }, samplesPresent()
      ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { removeSamples(); toast('Samples removed'); ctx.refresh(); } }, icon('bin'), ' Remove the samples')
      : h('span', { class: 'small muted' }, store.canChangeQuietly() ? 'The samples have been removed.' : 'Vdex is read-only, so no samples were added.')) },
];

/* ------------------------------ quotes and invoices, start to finish ------------------------------ */
// A beginner's course on a practice job Vdex makes, so nothing touches the real numbering (its documents are
// numbered Q-PRACTICE and INV-PRACTICE, which the numbering ignores). The hooks make the quote, send and accept it,
// make the invoice from it and record a payment, so each card shows the real thing at that point.
const PRACTICE = 'practice-booking';
const practiceJob = () => store.byId('bookings', PRACTICE) || store.db.bookings.find(b => b.practice) || null;
const plus = n => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
function makePracticeJob() {
  if (!practiceJob()) store.upsert('bookings', { id: PRACTICE, practice: true, title: 'Practice job (delete when done)', client: 'Sample client', type: 'corporate', date: plus(7), start: '09:00', end: '17:00', status: 'Enquiry', address: '1 Example Street', stakeholders: [{ id: 'sample-client', name: 'Sam Client', role: 'Producer', phone: '', email: 'client@example.com' }], crew: [], gear: [], deliverables: [{ id: 'sample-deliverable', name: 'Main film, 16:9', duration: '90 s', due: plus(30), status: 'Planned', link: '' }], notes: 'Made by the quotes and invoices walkthrough. Delete this booking when you are done: Edit, then Delete at the bottom.' });
  return practiceJob();
}
const toPracticeJob = async (patch = {}) => { await closeSheets(); if (!makePracticeJob()) return; await window.logiGo?.('bookings'); await wait(200); const m = await import('./pages/bookings.js'); m.openBooking(PRACTICE, patch); await wait(400); };
const patchPractice = fn => store.update(d => { const x = d.bookings.find(y => y.id === PRACTICE) || d.bookings.find(y => y.practice); if (x) { fn(x); x.updatedAt = Date.now(); } });
async function ensurePracticeQuote() {
  const m = await import('./money.js'), b = practiceJob(); if (!b || b.quote) return;
  const bl = m.billing();
  // Suggested from the booking, as the button does; prices the rates leave blank get example figures.
  const lines = m.suggestLines(b, 'quote', 'booking').map(l => ({ ...l, price: l.price === '' || l.price == null ? (/shoot day/i.test(l.desc) ? 600 : 120) : l.price }));
  patchPractice(x => { x.quote = { number: 'Q-PRACTICE', date: todayISO(), until: plus(30), lines, taxRate: Number(bl.taxRate) || 0, taxLabel: bl.taxLabel || 'Tax', notes: 'Example quote from the walkthrough. Includes one shoot day and the edit of the main film.', status: 'Draft', deposit: '', calc: 2 }; });
}
async function ensurePracticeInvoice() {
  const m = await import('./money.js'), b = practiceJob(); if (!b || !b.quote) return;
  if (!b.invoice) patchPractice(x => { x.invoice = { number: 'INV-PRACTICE', date: todayISO(), due: plus(14), lines: (x.quote.lines || []).map(l => ({ ...l, id: uid() })), taxRate: x.quote.taxRate, taxLabel: x.quote.taxLabel, notes: m.billing().terms || '', status: 'Draft', deposit: '', payments: [], calc: 2 }; });
  if ((practiceJob().invoice || {}).status === 'Draft') m.setDocStatus(PRACTICE, 'invoice', 'Sent');
}
const quoteState = async status => { const m = await import('./money.js'), b = practiceJob(); if (b && b.quote && b.quote.status !== status) m.setDocStatus(PRACTICE, 'quote', status); };
async function recordHalf() {
  const m = await import('./money.js'), b = practiceJob(); if (!b || !b.invoice || (b.invoice.payments || []).length) return;
  const t = m.totals(b.invoice);
  patchPractice(x => { x.invoice.payments = [{ id: uid(), date: todayISO(), amount: Math.round(t.total * 50) / 100, method: '', note: 'Practice payment' }]; });
}
const moneyView = kind => async () => { await closeSheets(); await window.logiGo?.('bookings'); await wait(150); const m = await import('./pages/bookings.js'); m.openBooking(PRACTICE, { view: 'money', kind }); await wait(400); };
const practiceRemover = ctx => h('div', { class: 'actions tour-done' }, practiceJob()
  ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => { store.remove('bookings', PRACTICE); toast('Practice job removed'); (await import('./pages/bookings.js')).showMonth(); ctx.refresh(); } }, icon('bin'), ' Remove the practice job')
  : h('span', { class: 'small muted' }, store.canChangeQuietly() ? 'The practice job has been removed.' : 'Vdex is read-only, so no practice job was made.'));

export const TUTORIALS = {
  setup: { name: 'Set up Vdex', page: null, hidden: true, dynamic: setupSteps },
  around: { name: 'Getting around', page: null, dynamic: () => { const word = searchWord(); return [
    T('The Rolodex', 'Spin it to move between sections: drag or swipe it, tap ▲ ▼, or use the arrow keys on a keyboard.', '.binder', '#rolodex'),
    T('The top bar', 'One slim row above the Rolodex: the search, then ☰, which opens the menu. A dot on ☰ is about your cloud storage: amber while it saves or when it needs you (sync is paused, or it wants you to sign in again), red when a save failed, and no dot when all is well. 🔒 appears beside it once a PIN is set and locks Vdex at once.', '.top'),
    T('Search everything', 'Tap the magnifier, on any page, to look through everything you keep in Vdex at once: bookings, crew, equipment, venues, insurance, quotes and invoices, call sheets and timecode notes. On a keyboard, / or Ctrl+K (⌘K on a Mac) opens it too.', '#searchBtn'),
    T('What to type', 'A name, a place, a serial number, a quote or invoice number, or a word from your notes. Several words narrow it down: every one of them must be there, in any order. Capitals and accents do not matter. It all happens on this device: nothing you type is sent anywhere or saved.', '#searchInput', { search: true }),
    T('What comes back', (word ? `Here Vdex has looked for “${word}”, a word from your own records. ` : '') + 'Results are grouped by the page they live on, the best match first, with the words you typed marked. The chips keep the results to one page and show how many each has. Tap a result to open that booking, person or item where it lives.', '#search .search-chips', '#search .search-blank', { search: true, before: () => window.logiSearch?.open({ show: true, query: word }) }),
    T('How syncing is going', 'The top of the menu says in words what the dot means: kept on this device only, synced, saving, paused, asking you to sign in again, or what went wrong.', '#menuStatus', { menu: true }),
    T('The menu', 'Text size and theme opens Display & accessibility. Favourites makes your own bar of shortcuts, on every page. Storage, sync & backups links your cloud storage and holds the backups.' + (native.isApp ? '' : ' Install Vdex is listed until Vdex is installed.') + ' The version of Vdex is at the bottom.', '#menu .menu-list', { menu: true }),
    T('Tutorial for this page', 'On any page, open the menu and tap this for that page’s tutorial. The first card has “Other pages…” to read about a page you are not on.', '#helpBtn', { menu: true }),
    T('The running clock', 'While the clock runs, this strip shows the time on every page: stop work or take a timed break from anywhere. Start it in the Hours box of the booking.', '#clockbar:not([hidden])'),
  ]; } },
  bookings: { name: 'Bookings calendar', page: 'bookings', steps: [
    T('Your calendar', 'Every booking on its days; today is outlined, multi-day shoots show on each of their days, and edit days show in their own colour. Tap a day to open it.', '.bk-home .cal-panel', '.bk-home .cal'),
    T('Views', 'Month, 2 weeks, Week, 3 days or Day. 3 days and Day lay the bookings out on the hours of the day, with golden hour shaded gold and the hours of darkness darker. Vdex opens on the view you picked here last, on this device.', '.bk-home .bk-views'),
    T('Moving through it', '‹ and › (or a swipe across the calendar) move by the view: a month, two weeks, a week, three days or a day. Today comes back to today.', '.bk-home .cal-nav'),
    T('Shoot days and edit days', 'All shows everything. Shoot days or Edit days keeps only those, on the calendar, a day’s list and Next up.', '.bk-home .bk-filters'),
    T('New bookings', '+ New starts a blank booking.', '.bk-home .page-head .btn.primary', '.bk-home .page-head'),
    T('More', 'More holds the rest. From template fills a new booking in from a project template you made, with its kit, crew, deliverables and schedule. Paste a date reads a date and times out of a message someone sent you and starts a booking with them; a whole schedule pasted at once becomes a list of bookings to tick and add together. Pipeline shows every project by stage. Call sheets lists each shoot’s sheet. Money has quotes and invoices. Hours & statistics and Calendar & email do what they say. Outside calendars shows your Google, Outlook or iCloud calendars as grey busy times, to see what clashes. Add from a link takes in a booking someone shared with you from their Vdex: paste the link or scan its QR code, and you see what it holds before anything is added.', '.bk-home .more-btn', '.bk-home .page-head'),
    T('Next up', 'The next few shoots: tap one to open it, or press and hold it for three seconds to delete it.', '.bk-home .bk-next-head + .list', '.bk-home .bk-next-head + .empty'),
  ] },
  day: { name: 'A day', page: 'bookings', steps: [
    T('The day', 'Step to the previous or next day, or swipe across the hours; Today comes back to today. On a day opened from the calendar, ‹ Calendar goes back to it.', '.cal-nav'),
    T('Sun and weather', 'Sunrise, sunset and golden hour for your location, with the forecast when the day is within two weeks.', '.sunline', '.wxline'),
    T('The hours', 'Each booking at its time, edit days in their own colour; anything without a time sits in the All day row. Golden hour is shaded gold and the hours of darkness darker, for the venue of the day’s shoot or your saved location. Hours after midnight are marked +1.', '.bk-dayview .bk-grid'),
    T('Views', 'Month, 2 weeks, Week, 3 days or Day.', '.bk-dayview .bk-views'),
    T('Bookings that day', 'Tap one to open it, or press and hold it for three seconds to delete it. Add another with + New or From template.', '.list', '.empty'),
  ] },
  booking: { name: 'A booking', page: 'bookings', steps: [
    T('The booking', 'Project, client, dates, times and address. A client on your Contacts opens their card from here; a name that is not there can be saved with ＋ Save to Contacts. Edit changes the details, including the edit days that show on the calendar in their own colour. Press and hold this box for three seconds to delete the booking.', '.bk-detail .card.hero'),
    T('More', 'The booking’s tools, each with a line on what it does: Share with crew (a read-only page for your cast and crew, never any prices; crew who use Vdex can add the shoot from it), Add to calendar, Share calendar event, Copy dates & times (the days and times as text, to paste into a message), Email, Hours & statistics, Gear list, Save as kit, Save as template, Apply template items and the Equipment page.', '.bk-detail .page-head .more-btn'),
    T('Weather and sun', 'One line over the booking: the sky, the high and low, the chance of rain, sunrise and sunset. Tap it for the full forecast (within two weeks of the day) and golden hour at the venue.', '.bk-detail .wx-bar'),
    T('Groups and folds', 'Below its summary the booking is in five groups: Production, People & places, Gear & media, Delivery and Business. Every part in them folds away, and its line says what is in it at a glance. Tap one to open it; Vdex remembers which ones you keep open.', '.bk-detail .bk-group-head', '#bk-callsheet > summary'),
    T('Call sheet', 'Whether the call sheet is started, a draft, sent, or changed since it was sent. Open it for the sheet itself.', '#bk-callsheet', { before: openTw('callsheet') }),
    T('Stripboard', 'Where the board stands: scenes, pages and shooting days. Open the board to plan the shoot scene by scene; after a shot-list import it asks you to check what it guessed.', '#bk-strip', { before: openTw('strip') }),
    T('Shot list', 'The shots to tick off on the day. Import a shot list and its scene headings fill the board as well.', '#bk-shots', { before: openTw('shots') }),
    // The fold fetches its file when it is opened, and the step frames its box once: it waits for the file, so the frame is not drawn round a fold of one line.
    T('Colour palettes', 'The look of the film. Build a palette on the colour wheel (one hue, neighbours, opposites, or three or four evenly spaced), and give it to the scenes it belongs to. The stripboard and the shot list then show each scene’s colours.', '#bk-palettes', { before: async () => { openTw('palettes')(); await import('./palette.js').catch(() => {}); } }),
    T('People', 'The client’s contacts, your crew with their call times and confirmations, and anyone hired in for the job. A stakeholder you typed can be saved as a client contact in one tap, and ＋ Crew team adds a whole team to the crew. Hired people go on the call sheet and the crew link like crew, and their cost into the budget; their role comes from the same menu of roles as on the Contacts page. Long lists fold after five.', '#bk-people', { before: openTw('people') }),
    T('Venue', 'The venue’s rules, access, parking and map, with a warning if your kit breaks a rule.', '#bk-venue', { before: openTw('venue') }),
    T('Equipment', 'The kit on this shoot, grouped by category, with a warning when an item is also booked elsewhere, and the items rented in with who they come from. More → Gear list prints it, or saves it as a PDF or a spreadsheet, with Out and In boxes to tick as it goes and comes back. More → Save as kit keeps the set for next time.', '#bk-kit', { before: openTw('kit') }),
    T('Media & backups', 'One row per card: tick as it reaches drive 1, drive 2, offsite and verified. A card can only be cleared once it is on two drives.', '#bk-media', { before: openTw('media') }),
    T('Deliverables', 'What the client gets, with due dates that appear in your calendar, status and links.', '#bk-deliverables', { before: openTw('deliverables') }),
    T('Licences', 'Music and stock licences kept with the project.', '#bk-licences', { before: openTw('licences') }),
    T('Hours', 'The clock for this job: Start work on the day (on an edit day, or any other day, the hours count as editing), Stop work, timed breaks against the approved allowance, and the total so far with overtime. While it runs, its line shows the time, and a strip under the Rolodex repeats it on every page.', '#bk-hours', { before: openTw('hours') }),
    T('Workflow, budget, quote and invoice', 'One box for the project’s progress and its money. Closed, the line shows the budget, the quote, the invoice and the stage at a glance; open it for the checklists and the documents.', '#bk-work > summary'),
    T('Stages', 'Every project moves Enquiry → Quoted → Confirmed → Prepped → Shot → In post → Delivered → Archived. Tap a stage to move it; the checklist underneath belongs to the current stage.', '.bk-detail .stage-strip', { before: openWork }),
    T('The checklist', 'Tick things off one by one, or Check all for the whole stage; add your own lines, and tap an arrow to open the tool a line is about. When a stage is complete, Next moves the project on, and once every stage is done Vdex asks whether to archive the project.', '.bk-detail .checklist', { before: openWork }),
    T('Budget', 'What the job will cost you, line by line, in categories you pick from a list. Fill from booking adds your crew and hired people at their rates, your rentals and your licences. It compares with the quote, and only you see it.', '#bk-budget', { before: openWork }),
    T('Money', 'The quote and the invoice for this booking.', '#bk-money', { before: openWork }),
  ] },
  strips: { name: 'Stripboard & shot list', page: 'bookings', steps: [
    T('The stripboard', 'One strip per scene, in shooting order: the scene number, interior or exterior and the time of day, the set, what happens, the cast numbers and the pages in eighths.', '.sb-page .sb-board'),
    T('The shot list', 'The same shot list as on the booking, under the board: tick shots off on the day, and import a list to fill the board from its scene headings.', '#sb-shots'),
    T('Colour palettes', 'The look of the film, under the shot list. Build a palette on the colour wheel (one hue, neighbours, opposites, or three or four evenly spaced), and give it to the scenes it belongs to. Each of those strips then carries its colours as a band along its lower edge, and the colour script shows the whole film scene by scene, in story order.', '#sb-palettes'),
    T('Scenes from the script', 'Pick a Word, Fountain or text script and each scene heading becomes a strip, with its speaking cast and an estimated page count. ＋ Scene adds one by hand.', '.sb-page .sb-tools'),
    T('Colours', 'As on a paper board: white interior day, yellow exterior day, blue interior night, green exterior night.', '.sb-page .sb-legend'),
    T('Move strips', 'Drag a strip by its ⠿ handle, or focus the handle and use the up and down arrow keys. Tap a strip to edit it or send it to a day.', '.sb-page .sb-handle'),
    T('Shooting days', 'Each black strip ends a day and adds up its pages and scenes; anything below the last one is not scheduled yet. ⚖ Spread over the days (in ⋯ More) shares the pages out evenly; ↕ Group unscheduled by location puts scenes at the same set together.', '.sb-page .sb-break'),
    T('More', '⋯ More holds the board’s other tools: ＋ Add a banner (a line such as a company move), ＋ Add a day, ⚖ Spread over the days, ↕ Group unscheduled by location, 👥 Cast, and 🖨 Print the board, a one-line-per-scene schedule with the cast list. The call sheet and the crew link show each day’s scenes.', '.sb-page .page-head .more-btn'),
  ] },
  callsheet: { name: 'Call sheet', page: 'bookings', steps: [
    T('Edit the sheet', '‹ Booking goes back. ⋯ More has Save PDF, Share, Web page, Copy text and Mark as sent. Edit sheet turns the document’s fields into boxes you can type in; Done saves a new version.', '.cs-page .page-head'),
    T('State', 'Draft, sent, or changed since it was sent, with the version number. ⋯ More → Mark as sent when it has gone out another way.', '.cs-page .status-line'),
    T('Send it', 'Print uses this device’s print dialog and Email crew is addressed to everyone on the shoot. In ⋯ More, Save PDF makes a file for the share sheet; Share, Web page and Copy text cover the rest.', '.cs-page .cs-send'),
    T('Forecast', 'The weather for the shoot day at the venue. Add to call sheet puts it on the sheet so it prints.', '.cs-page .wxline'),
    T('The sheet', 'Built from the booking, venue, crew and hired people, kit and rentals, and the sun for the day, plus everything you add in Edit sheet: call times, the schedule, who is on set, dress code, emergency contact and instructions.', '.cs-page .cs-paper'),
  ] },
  money: { name: 'Quote and invoice', page: 'bookings', steps: [
    T('Quote or invoice', 'Each booking has one of each; switch here. A tick means it exists.', '.money-page .seg'),
    T('State and total', 'Draft, sent, accepted or paid, the total, and overdue when an invoice passes its due date unpaid.', '.money-page .status-line'),
    T('Build it', 'Edit the lines by hand, or add suggested lines: from the booking (shoot days, crew at their day or hourly rates, kit, deliverables), from your price list, from the quote, or from the hours logged. Mark as sent, accepted or paid ticks the pipeline.', '.money-page .actions'),
    T('Send it', 'Print, Save PDF, Email client (to the contacts on the booking; on a booking added from a shared link, to the person who shared it and the contacts you added yourself), Share, Web page, Copy text.', '.money-page .actions ~ .actions'),
    T('Get paid', 'Link for the client opens the document as a web page with Pay buttons for the balance; record payments as they arrive, and send a reminder when an invoice is overdue. Your PayPal, Venmo, Cash App, payment page, UPI and bank details live under Settings → Work & billing → Quotes & invoices.', '.money-page .pay-actions'),
    T('The document', 'Your details from Settings → General → Profile, the client with their billing address and VAT or tax number from Contacts, the lines, tax and totals, the terms, and on an invoice the Pay buttons, bank details and a bank QR code from Settings → Work & billing → Quotes & invoices.', '.money-page .cs-paper'),
    T('Start one', 'From the booking suggests the lines at your rates; From the price list adds the lines you tick; an invoice can also start from the quote or from the hours logged; or start blank.', '.money-page .stack .actions'),
  ] },
  moneycourse: { name: 'Quotes & invoices, start to finish', page: 'bookings', course: true, steps: [
    C('Quotes and invoices, start to finish', 'About five minutes, on a practice job that Vdex makes for you, so nothing touches your real numbering. Next moves on, Back re-reads, Skip leaves at any point, and the last card removes the practice job.'),
    C('How it works', 'Every booking has one quote and one invoice. A quote goes Draft → Sent → Accepted (or Declined); an invoice Draft → Sent → Paid. Marking the quote sent ticks the Quoted stage of the project’s checklist; marking the invoice sent and then paid ticks the Delivered stage. Numbers run on from the prefixes you set.'),
    T('Your rates, once', 'Day rate, hour rate for editing, overtime, and the equipment package per day. They price the lines Vdex suggests; each crew member’s own rate is on their card in Contacts.', '#page details[data-s="Quotes & invoices"] .grid2', { go: 'settings', before: revealSetting('Quotes & invoices') }),
    T('Tax, numbering and terms', 'The tax name and rate, the number prefixes and where numbering starts, how long quotes stay valid, when invoices fall due, and the payment terms printed on every invoice.', '#page details[data-s="Quotes & invoices"] .grid2 ~ .grid2'),
    T('Your price list', 'The things you charge for again and again, with your prices, to tick into a quote or an invoice: a filming day, a drone day, colour grading, rush delivery. It starts from typical rates where you work; change any price to yours.', '#page details[data-s="Quotes & invoices"] .price-list-btn'),
    T('Getting paid', 'Add the ways you like to be paid. Every invoice then carries a Pay button for each one with a link, your bank details with a QR code, and your own instructions.', '#page details[data-s="Quotes & invoices"] .pay-methods'),
    T('The practice job', 'A booking Vdex just made for this walkthrough: next week, for a sample client. Its workflow, budget, quote and invoice live in this one box; closed, the line shows them at a glance.', '#bk-work > summary', { before: () => toPracticeJob() }),
    T('Quote and invoice rows', 'One row each at the bottom of the box: the number, the state and the total, with Open, or Create when there is none yet.', '#bk-money', { before: openWork }),
    T('The quote', 'Made from the booking, as ＋ From the booking does: a line per shoot day at your day rate, each crew member at theirs, the kit, and the deliverables. On the practice job the prices are examples. Quote or Invoice switches here; a tick means it exists.', '.money-page .seg', { before: async () => { await ensurePracticeQuote(); await moneyView('quote')(); } }),
    T('State and total', 'Draft for now, with the total. It becomes Sent, Accepted or Declined as you mark it.', '.money-page .status-line'),
    T('Change it', 'Edit opens every line, the tax rate, the status and the notes. The ＋ buttons add lines: from the booking, from your price list, or from the hours logged.', '.money-page .actions'),
    T('Send it', 'Print, Save PDF, Email client (to the contacts on the booking; on a booking added from a shared link, to the person who shared it and the contacts you added yourself), Share, Web page or Copy text. Then Mark as sent, and the Quoted stage ticks itself.', '.money-page .actions ~ .actions'),
    T('Sent, then accepted', 'Marked sent, the quote waits in the Money overview as quoted and awaiting. When the client says yes, ✅ Accepted records it.', '.money-page .status-line', { before: () => quoteState('Sent') }),
    T('The client’s link', 'Link for the client opens the document as a web page, with Pay buttons on an invoice. Copy it, share it or email it; the link holds the document itself, so there is no server in between.', '.money-page .pay-actions'),
    T('Now the invoice', 'The Invoice tab. With the quote accepted, start the invoice From the quote; From hours logged bills the days and hours the clock recorded; From the booking suggests again.', '.money-page .stack .actions', { before: async () => { await quoteState('Accepted'); await moneyView('invoice')(); } }),
    T('The invoice', 'Made from the quote: the same lines, due in 14 days (Settings sets the days), and already marked sent. It counts as invoiced and unpaid until the money arrives; past its due date it shows overdue, and Send a reminder emails the client with the link.', '.money-page .status-line', { before: ensurePracticeInvoice }),
    T('Record a payment', 'As money arrives, Record a payment: the date, the amount and how it came. A part payment shows the balance; the last one marks the invoice Paid, and the Delivered stage ticks itself.', '.money-page .pay-actions'),
    T('Payments received', 'Half of the practice invoice was just recorded as paid: the list shows each payment, and the status line the balance still due.', '.money-page .pay-list', { before: recordHalf }),
    T('The document', 'Your details from Settings → General → Profile, the client from the booking, the lines, tax and totals, the terms, and on an invoice the Pay buttons and bank details.', '.money-page .cs-paper'),
    T('The Money overview', 'Bookings → More → Money: what is invoiced and unpaid, overdue, quoted and awaiting, and paid this year, with every booking that has a quote or an invoice, and a spreadsheet of the invoices for the accountant.', '.sheet .stats', { before: async () => { await closeSheets(); const m = await import('./money.js'); m.openMoney(() => {}); await wait(300); } }),
    { title: 'Tidy up', text: 'That is the whole loop: rates once, the quote from the booking, send and accept, the invoice from the quote, payments and reminders. The practice job can go now, with the button here, or later from its page: Edit, then Delete. Your own numbering was not touched.', target: null, before: closeSheets, body: practiceRemover },
  ] },
  budget: { name: 'Budget', page: 'budget', steps: [
    T('What you earn and keep', 'Earned is what clients paid you (before the VAT or sales tax you charged them), then your costs, the profit, what to set aside for tax at your own rate, and your take-home. Choose this month, a tax year or all time. A planning estimate, not tax advice.', '.bu-stats', '.bu-when'),
    T('Add a cost', '+ Cost adds a business cost not tied to a job: software, insurance, gear, travel. Vdex remembers the category you choose for each shop or service, and a receipt photo stays on this device. More has mileage, regular costs, gear to save for, the Money overview and the settings.', '#page .page-head'),
    T('Left over this month', 'Earned, less costs, the tax set aside and what goes to your gear plans.', '#bu-left'),
    T('Gear to save for', 'A wish list with a plan: what to put aside each month, whether it fits what you usually have left over, Add savings, and Bought it, which puts the item in Equipment.', '#bu-gear'),
    T('Regular and yearly costs', 'Subscriptions, servicing and your insurance premiums, with what to put aside each month. Paid it adds the payment to your costs and starts the next round.', '#bu-regular'),
    T('Your year', 'Profit by month, the most and least profitable jobs, and the year in review with a spreadsheet for your accountant.', '#bu-review', '#bu-months'),
  ] },
  crew: { name: 'Contacts', page: 'crew', steps: [
    T('Your contacts', 'The crew you hire and the clients who hire you. + Add creates a contact: choose Crew, Client, or both, then their details: for crew a role, a day or hourly rate and a link to their work; for a client a job title, a company, and a billing address and VAT or tax number for your quotes and invoices.', '#crew .page-head', '.page-head'),
    T('Crew or clients', 'All, Crew and Clients show everyone, your crew, or your clients.', '#crew .chips.by-kind', '.chips'),
    T('Filter by group, then by role', 'Tap a group, such as Camera, to see only those people. When the group holds more than one role, a second row narrows it to one. Roles you typed yourself are under My roles, and crew with no role under No role.', '#crew .chips.by-dept', '.chips'),
    T('Crew teams and companies', 'A crew team is a named group of crew, such as your wedding crew. A company holds the client contacts who work there, and its own billing address and VAT or tax number. Make them under More, or with the buttons in their folds.', '#crew .ct-groups', '.page-head'),
    T('Clients from your bookings', 'Under Clients, the client names you typed on bookings are listed: one tap makes each a company or a client.', '#crew .ct-from-bookings', '.page-head'),
    T('More: Add from a link', 'Under More, Add from a link takes a contact card someone shared from their Vdex (the QR code on their Me page): paste the link or scan the code, and they join your Contacts as crew with their role, phone, email and website.', '#crew .more-btn', '.more-btn'),
    T('Find someone', 'Search by name, role, company or job title.', '#crew .search', '.search'),
    T('Roles', 'A person’s role is picked with the Role button in their form (+ Add, or ✎ on a card): a menu of film, television and video roles in groups such as Producing, Camera, Lighting and Sound. Open a group and tap a role, search for it by any of its names, or type one of your own, which is kept under My roles for next time.', '#crew .page-head .btn.primary', '.page-head .btn.primary'),
    T('A person', 'Call, text or email them from here, see their work, and which of your bookings they are on: for a client, the bookings they are client on.', '.crew-card'),
  ] },
  gear: { name: 'Equipment', page: 'gear', steps: [
    T('Items and kits', 'Items is everything you own. Kits are named sets of gear for the shoots you do most; tick a kit on a booking to load its gear.', '.seg[role=tablist]'),
    T('More: gear lists, importing, sharing and the asset register', 'More holds the page’s tools. Asset register (CSV) exports everything with serial numbers, values, warranty and last service: for the insurer, and for the police if kit goes missing. Gear list… makes a list to print, save as a PDF or open as a spreadsheet, with an Out box and an In box on every line: pick whole kits, single items and how many, or the whole inventory. Import… brings in the kit list you already keep, from a CSV or Excel file or pasted text: Vdex shows what it takes each column for, you correct it, and nothing is added until you say so. Share… hands the whole list, a kit or the items you tick to a workmate as a link or QR code, serial numbers and values included. Add from a link takes in a list someone shared with you, and asks what to do with serial numbers you already have.', '#page .more-btn'),
    T('Due for service', 'Items whose service is overdue or whose warranty is about to end.', '#page .warn'),
    T('Totals', 'How many items, what they are worth, and how many are booked ahead.', '.stats'),
    T('Find an item', 'Search by name, serial number or place; the chips filter by category, and the 📍 chips by where things are.', '.search', '.chips'),
    T('An item', 'Quantity, serial, value, where it is and which shoots it is booked on. Tap the 📍 place to move it (loading the van, lending a lens, off to the repair shop). 🔧 opens its service log; ✎ edits it (service interval, warranty, firmware).', '.gear-card'),
    T('Service log', 'Services, cleans, calibrations, repairs and firmware updates, with dates and costs. Set a service interval and Vdex reminds you.', 'button[aria-label^="Service log for"]'),
    T('Kits', 'Each kit lists its gear and notes. New kit makes one; a booking can also be saved as a kit. 🖨 prints or exports the kit as a gear list, with Out and In boxes.', '#page .list .card'),
  ] },
  field: { name: 'Field tools', page: 'field', steps: [
    T('Five tools', 'Sun and golden hour, Polaris, white balance, noise meter and range finder.', '.seg.tools'),
    T('Location', 'Use GPS, or type a place, for the sun and Polaris tools. Saved under Settings → Field tool defaults.', '.loc-actions', '#field .card'),
    T('The tool', 'Sun: times, direction and a slider through the day; aim the phone to find it. Polaris: where it is tonight. WB: a rough colour temperature. Noise: a sound level, calibrate it once. Range: ' + (native.isApp ? 'the tilt method' : 'AR on Android, the tilt method anywhere') + '.', '.tool-body'),
    T('Live readings', 'Numbers update as you move the phone.', '.readouts'),
    T('Accuracy', 'Phones estimate; the warning says how far to trust each tool.', '#page .warn'),
  ] },
  insurance: { name: 'Insurance', page: 'insurance', steps: [
    T('Your policies', '+ Add stores a policy: type, provider, number, cover, premium, renewal date, claims line and a link to the document.', '#insurance .page-head', '.page-head'),
    T('Cover at a glance', 'Policies, premiums per year, and the value of the kit you logged.', '.stats'),
    T('Under-insured?', 'A warning when your equipment cover is below the value of the kit you own.', '#page .warn'),
    T('A policy', 'Renewal date, cover, the claims line to call, and the document.', '#page .list .card'),
  ] },
  me: { name: 'Me', page: 'me', steps: [
    T('Your card', 'Name, business, title and where you are based, as entered under Settings → General → Profile; your details also go on call sheets, quotes and invoices.', '.id-card'),
    T('QR code', 'Contact card opens a small page with your details: whoever scans it can save you to their phone, or add you to their Contacts in their own Vdex. Phone contacts is the plain card a phone’s camera saves by itself. Website opens your site.', '#me .seg', '.seg'),
    T('The code', 'Anyone can scan it with their camera. Share contact (.vcf) hands over the contact file instead, and My card’s link… gives the link the code holds, to copy, share or email.', '.qr'),
    T('Contact lines', 'Phone and email, tappable.', '#me .card.kv', '.card.kv'),
  ] },
  settings: { name: 'Settings', page: 'settings', dynamic: () => {
    const blurbs = { 'Account': 'Whether this Vdex is your own or in a team: start or join a team here, and in a team switch between the two, download everything, see your devices or leave.', 'General': 'Display & accessibility, your profile, and About & Licence: open it to see the three.', 'Work & billing': 'Project and workflow templates, quotes and invoices, hours and breaks.', 'Storage, sync & backups': 'Link one cloud storage and every device shares one database; below it, export and import backups, restore an automatic cloud backup, load sample data, erase everything.', 'Security': 'A PIN, fingerprint or face unlock, and encrypted data whenever Vdex is locked or in the background.', 'Calendar & email': 'Send bookings to your calendar once, subscribe to a live feed, or keep a two-way sync.', 'Display & accessibility': 'Text size, bigger buttons, contrast, animation and the colour theme, including camera-brand themes.', 'Field tool defaults': 'Your location, units, range-finder camera height and noise-meter calibration.', 'Hours & breaks': 'Standard day, break notifications, default approved break.', 'Quotes & invoices': 'Your rates, price list, tax, numbering, payment terms and bank details.', 'Project templates': 'Your own job types: what a new booking of that kind starts with.', 'Workflow templates': 'The checklists for each job type and each stage.', 'Profile': 'Your name, business and contact details for call sheets, quotes, invoices and the Me page: the one place to change them.', 'Install': 'Add Vdex to your home screen or desktop.', 'About & Licence': 'Version, updates, your licence, the tour and the legal pages.' };
    // Groups first, then the sections inside each (the group is opened so they can be pointed at), then the rest.
    // Looked up when the step runs, not when the steps were made: a redraw in between replaces every section.
    const openUp = sel => () => { const live = document.querySelector(sel); for (let p = live && live.parentElement && live.parentElement.closest('details'); p; p = p.parentElement && p.parentElement.closest('details')) p.open = true; };
    return [...document.querySelectorAll('#page details.settings-group, #page details.settings-section')].map(el => {
      const title = el.dataset.s || el.querySelector(':scope > summary .ss-title')?.textContent || 'Section';
      const inGroup = !!(el.parentElement && el.parentElement.closest('details.settings-group'));
      const sel = `#page details[data-s="${title.replace(/"/g, '')}"]`;
      return { title, text: blurbs[title] || 'Open the section to see its settings.', target: [sel + ' > summary'], before: inGroup ? openUp(sel) : undefined };
    });
  } },

  tccourse: { name: 'Timecode, start to finish', page: 'tcnotes', course: true, steps: [
    C('Timecode, start to finish', 'About five minutes, on a practice log that Vdex creates for you, so you can try every part without a camera. Delete the practice log afterwards from its ⚙ settings. Next moves on, Back re-reads, Skip leaves at any point.'),
    C('What timecode is', 'A camera stamps every frame with a running clock: hours, minutes, seconds and frames, like 01:04:22:15, and the editor sees the same stamp on the footage. If your notes carry the camera’s timecode, “the good take” or “plane overhead” is one search away in the edit, however many cards and cameras there were.'),
    C('Free run or record run', 'Free run: the camera’s clock always counts, like a wall clock, even between takes. Most documentary, event and corporate work. Record run: it counts only while recording, so each take carries on from where the last one stopped; common on drama, and the default on some cameras. Vdex handles both, but it must know which: check the camera’s timecode menu.'),
    C('Frame rate', 'Pick the camera’s timecode frame rate, which is not always the sensor or project rate: 23.976 for most mirrorless and cinema cameras shooting 24p, 25 in PAL regions, 29.97 for NTSC broadcast. 29.97 and 59.94 come in drop frame (DF, shown with a semicolon) and non-drop; the camera menu says which. A wrong rate makes stamps drift by a few seconds every hour.'),
    T('Start a log', '+ New log: one per camera and per shoot day. Name it clearly (job, day, camera), set the frame rate and the mode to match the camera, and tie it to the booking. The practice log for this walkthrough is already in the list.', '#page .page-head .actions .btn.primary', { before: toLogs }),
    T('Your logs', 'Each card shows the date, the frame rate, the camera and how many notes it holds; the green pill means it is synced. Tap one to open it. Logs travel with your cloud storage, so a laptop linked to the same storage sees them too.', '#page .list'),
    T('Inside a log', 'The header: ‹ Logs goes back, 🔗 links another device, Export shares the notes, and ⚙ opens the log’s settings: frame rate, mode, whether each take is logged, and delete.', '.tc-log-head', { before: openPractice }),
    T('Sync', 'Once per log, Vdex has to learn what the camera’s clock says. That is Sync (Re-sync once it is done). The next four steps go through the sheet it opens.', '.tc-head .card-row .btn'),
    T('What the phone thinks', 'When a log is already synced, the top of the sheet shows the timecode the phone expects the camera to show right now. Hold the phone next to the camera and compare. A difference of a second or more means drift: sync again.', '.sheet .tc-live', { before: openSyncSheet }),
    T('Recording right now?', 'Record run only. Tick it if the camera is rolling while you sync, so the phone counts from the moment you tap; leave it unticked if the camera is stopped and holding a timecode.', '.sheet label.check.card'),
    T('Type what the camera shows', 'Read the camera’s timecode display, type it, and tap Sync at the exact moment the display shows that value. A trick: type the next round number, say 01:05:00:00, and tap Sync as the camera reaches it. Being a second out matters; the frame does not.', '.sheet .row-edit'),
    T('Or scan the display', 'Use camera turns on the phone’s camera. Point it at the camera’s timecode display and tap Scan: the reading is taken at the instant you tap and the digits are worked out afterwards, so a slow read never puts you out. The text reader downloads once, so do that with a connection, and check the digits before you accept them.', '.sheet .tc-cam-btn', '.sheet .tc-cam', '.sheet .cam-wrap'),
    T('Start again', 'Clear sync forgets the sync. Re-sync after a battery change, after the camera has been off, or whenever the comparison at the top looks out.', '.sheet .tc-clear'),
    T('The clock', 'Back on the log: the camera’s timecode as the phone follows it, frame by frame. Dashes mean not synced yet. In record run it holds still between takes.', '.tc-clock', { before: closeSheets }),
    T('State', 'The frame rate, the mode, and when and how the sync was done: by hand or by camera scan. In record run it names the take that is recording.', '.tc-head > .muted.small'),
    C('Roll and cut', 'In record run the log shows ● Roll and ■ Cut. Tap Roll as the camera starts and Cut as it stops: the clock pauses between takes and each take is logged as a note with its length, so the editor gets a take list for free. The practice log is free run, so they are not shown here.'),
    T('Take a note', 'Type what you see: “plane overhead”, “great take”, “boom in shot”. The timecode is captured the moment you start typing, not when you finish, so the stamp is the moment you noticed it. Enter adds the note.', '.tc-composer', { before: backToNotes }),
    T('Mark now', '⏺ Mark now drops a stamp with no words for a fast moment; tap the note later to add the text. Next note at shows the stamp the next note will get.', '.tc-composer .card-row'),
    T('Your notes', 'In timecode order. Tap the text to edit it, the timecode to correct it (a note taken before syncing says unsynced and can be fixed here), and a quoted line to jump to that spot in the script.', '.tc-notes'),
    T('The script', 'Add the script and tap any line, or press and hold to select words, to pin a stamp to it. Word documents, Google Docs (downloaded as Word, or shared to Vdex on your phone), plain text and Fountain all work, and Try a sample script shows how.', '.script', '#page .tc-pane .empty', { before: tab(2) }),
    T('Mark a line', 'What you selected shows here with the live timecode. Mark stamps it; Mark + note stamps it with a note. The badge on the line shows its stamp; tap it to read the note.', '.sc-bar'),
    T('Replace or remove', 'The script’s name and counts. Replace swaps the document and keeps your notes and their quotes.', '.sc-head'),
    T('The prompter', 'For scripted pieces to camera: the script full screen for the talent, scrolling at the speed they speak, with the read time worked out. Set it up for the screen it runs on: mirrored for a beam-splitter rig, the text size, the speed in words a minute, where the reading line sits.', '.pr-pane', { before: view('prompter') }),
    C('Takes from the prompter', '● Roll in the prompter logs a take and starts the scroll after a countdown; ■ Cut stops both and asks ★ Good or ✕ No good. Start lower down (drag the text, or hold a line and Start from here) and the take is logged as a pickup from that line. ⚑ marks the line being read. Without a sync takes carry the time of day; with one, the camera’s timecode.'),
    T('Link a laptop', 'Two devices, one log: show a code on one, scan it on the other, then scan the reply. Same Wi‑Fi or hotspot, no internet, no account. Their clocks are measured against each other, so stamps agree to a few milliseconds. Typing on a laptop while the phone sits by the camera is the comfortable set-up.', '.sheet .actions.center', '.sheet .link-code', '.sheet .link-state', { before: async () => { await view('notes')(); await openLinkSheet(); } }),
    T('Export for the editor', 'Share as text for anyone, or as a spreadsheet (CSV) with the timecode, the note, the script line and the time it was captured, which an editor turns into markers.', '.sheet .sheet-body', { before: openExportSheet }),
    T('Log settings', '⚙ changes the frame rate, free or record run, whether each take is logged as a note, and deletes the log. The practice log can go once you are done.', '.tc-log-head .actions .icon-btn', { before: closeSheets }),
    C('On set, in order', '1. A new log per camera, matching its frame rate and mode. 2. Sync next to the camera; re-check after lunch and battery changes. 3. Notes as things happen; Mark now for fast moments. 4. Record run: Roll and Cut with the camera. 5. Script marks for scripted work. 6. Export the CSV for the editor the same evening, while it is fresh.'),
    C('When something looks wrong', 'Stamps a few seconds out: the frame rate is wrong or the camera drifted; fix the rate in ⚙ and re-sync. The clock shows dashes: not synced yet. Notes say unsynced: they were taken before the sync; tap their timecode to correct them. Two cameras: one log each, synced separately. Phone and laptop disagree: link them. The 📖 Guide on the logs page goes into all of it.'),
  ] },
  tcnotes: { name: 'Timecode notes: your logs', page: 'tcnotes', steps: [
    T('One log per camera or day', '+ New log starts one: name it (camera, card, day), pick the frame rate, say whether the camera’s timecode is free run (always counting) or record run (counts only while recording), and tie it to a booking.', '#page .page-head .actions .btn.primary', '#page .page-head'),
    T('More: Link device', 'More → Link device pairs this phone with a laptop on the same Wi‑Fi or hotspot, with no internet or account. One shows a code, the other scans it, then they swap. While linked, the open log, its sync, Roll/Cut and every note stay identical on both; the linked device’s name then shows beside More. More also holds the Guide and the Prompter.', '#page .page-head .more-btn'),
    T('The idea', 'Sync the phone to the camera’s timecode once. After that every note is stamped with the camera’s timecode the moment you start typing, ready for the edit.', '#page .page-head + p', '#page p.muted.small'),
    T('Your logs', 'Each card shows when it was made, its frame rate, whether it is synced and how many notes it holds. Tap one to open it. Logs travel with your cloud storage like everything else.', '#page .list', '#page .empty'),
  ] },
  tclog: { name: 'Timecode notes: a log', page: 'tcnotes', steps: [
    T('Link, export, settings', '🔗 links another device so you both write on this log. Export shares the notes as text or a spreadsheet. ⚙ changes the log’s frame rate, free run or record run, and whether each take is logged as a note.', '.tc-log-head .actions'),
    T('Sync', 'Once per log: tap Sync and match the camera, by typing the timecode it shows or by scanning its display. Re-sync after a battery change or if the camera was reset.', '.tc-head .card-row .btn'),
    T('The clock', 'The camera’s timecode as this phone follows it, drop-frame aware. Dashes mean not synced yet. In record run it holds between takes.', '.tc-clock'),
    T('State', 'Frame rate, mode, and when and how it was synced, by hand or by camera scan. In record run it says which take is recording.', '.tc-head > .muted.small'),
    T('Roll and cut', 'Record run only. Tap Roll as the camera rolls and Cut as it stops: the clock pauses between takes and each take is logged with its length.', '.rollcut'),
    T('Notes, script, prompter', 'Switch between your notes, the script and the prompter. On a wide screen the notes and the script sit side by side.', '.tc-views', '.tc-modes', { before: view('notes') }),
    T('Take a note', 'The timecode is captured the moment you start typing, not when you finish, so the stamp is the moment you saw it. Enter adds the note. ⏺ Mark now drops a stamp with no text for a fast moment; type the words later.', '.tc-composer'),
    T('Your notes', 'Tap a note’s text to edit it, its timecode to correct it, and a quoted line to jump to where it sits in the script. Notes sync to a linked device and to your cloud storage.', '.tc-notes'),
    T('The script', 'Add a Word file, paste text, or try the sample. Then mark it: tap a line, or press and hold to select words, and Mark pins a stamp to that spot.', '.script', '.tc-pane .empty', '#page .empty', { before: tab(2) }),
    T('Replace or remove', 'The script’s name, how many lines and marks it has, and Replace or Remove. Replacing keeps your notes and their quotes.', '.sc-head', { before: tab(2) }),
    T('Mark a line', 'What you selected shows here with the live timecode. Mark stamps it; Mark + note stamps it with a note. Prompt from here opens the prompter on that line; Edit line changes its words, and its marks stay on it.', '.sc-bar', { before: tab(2) }),
    T('The prompter', 'The script full screen for the talent, scrolling at the speed they speak: the read time, where to show it, and the takes rolled from it, each with its rating. Inside it, three buttons: Edit the script, Prompt, and Controls for the screen.', '.pr-pane', { before: view('prompter') }),
    T('Open it', 'Full screen. Roll there starts a take and the scroll together; Cut ends both and asks whether the take was good. The ? inside it goes through its buttons.', '.pr-open', '.pr-pane .empty .btn.primary'),
    T('Back to the notes', 'Everything you mark on the script, and every take rolled on the prompter, also appears in the notes list.', '.tc-views', '.tc-modes', { before: view('notes') }),
    T('More walkthroughs', 'Tap ? inside the Sync, Link device, Add script and Export sheets for their own steps.', '.tc-log-head .actions'),
  ] },
  tcsync: { name: 'Timecode: syncing', page: null, sheet: true, steps: [
    T('What the phone thinks', 'If this log is already synced, this is the timecode the phone expects the camera to show right now. Compare them, and re-sync if it has drifted.', '.tc-live'),
    T('Recording right now?', 'Record run: tick if the camera is rolling as you sync; leave it unticked if the camera is stopped and holding its last timecode.', 'label.check.card'),
    T('Type it', 'Read the camera’s display, type the timecode, and tap Sync at the exact instant the camera shows that value. A second out matters; the frame does not.', '.row-edit'),
    T('Scan it', 'Use camera, point the phone at the camera’s timecode display and tap Scan: the reading is taken the moment you tap, so a slow read does not put you out. The text reader downloads once, so do that with a connection.', '.tc-cam', '.cam-wrap'),
    T('Start again', 'Clear sync forgets the sync so you can redo it.', '.tc-clear'),
  ] },
  tclink: { name: 'Timecode: linking devices', page: null, sheet: true, steps: [
    T('A direct link', 'Phone to laptop on the same Wi‑Fi or hotspot, with no internet and no account. The link ends when either side closes the app; your cloud copy carries on regardless.', '.sheet-body p.small.muted'),
    T('Two scans', 'Show a code on one device. On the other tap Scan a code and scan it; it shows a reply; scan the reply with the first device. No camera on a laptop? Copy the code and paste it on the other side.', '.actions.center', '.link-code'),
    T('Linked', 'The clocks are measured against each other, so timecode stamps agree to a few milliseconds. The open log, its sync, Roll/Cut and every note stay identical on both. Unlink stops it.', '.link-state[data-s=connected]'),
  ] },
  tcimport: { name: 'Timecode: adding a script', page: null, sheet: true, steps: [
    T('A script you have used', 'Scripts from your other logs, with any changes made to them there. Choosing one takes a copy for this log.', '.imp-recent'),
    T('A script file', 'Word, PDF, Final Draft (.fdx), Fountain or plain text, read on this device. A script in VIDEO and AUDIO columns is read that way: the audio is what is read. Word’s bold and underlining come through for the prompter. On a computer, drop the file here.', '.imp-word'),
    T('Google Docs', 'Where it is switched on, Choose from Google Docs opens Google’s own picker and reads the Doc you choose. Otherwise download the Doc as Word, share it to Vdex from the Docs app on your phone, or copy it and paste it here (📋 does it in one tap where the browser allows).', '.imp-gdocs'),
    T('Try a sample', 'A short sample script, to see how marking works.', '.tc-sample'),
    T('What was found', 'The lines Vdex read. Use this script loads them; replacing a script keeps your notes and their quotes.', '.import-preview'),
  ] },
  tcprompt: { name: 'The prompter', page: null, sheet: true, root: () => document.querySelector('.prompter'), steps: [
    T('Edit, Prompt, Controls', 'Three buttons run it. ✎ Edit shows the whole script as text to change; ▶ Prompt shows it full screen to the talent; ☰ Controls slides out everything about the screen.', '.pr-modes', { before: prPanel(false) }),
    T('The script, full screen', 'At the size, speed and look set for this screen. Tap the text to start and stop it, drag it or use the mouse wheel to move it, and hold a line to start from it, mark it or edit it.', '.pr-line.now', { before: prPanel(false) }),
    T('The reading line', 'The talent reads the line beside the pointer. Lines that have scrolled past it are dimmed. Drag a pointer up or down to move the line over the script: the script stays where it is. While it is paused, the ⋮ beside the pointer marks its menu: tap it, or right-click the line, for the highlight bar, the pointer, its colour and strength, and a lock.', '.pr-marker', { before: prPanel(false) }),
    T('The camera’s timecode', 'As this device follows it, once the log is synced in TC Notes. Takes and ⚑ marks carry it. Beside the script’s name: its words and how long it takes at this speed.', '.pr-tc', { before: prPanel(false) }),
    T('Roll and Cut', 'Roll as the camera rolls: the take is logged, a countdown runs and the script starts. Cut stops it, logs the take’s length and asks whether it was good. A take that starts below the first line is a pickup from that line.', '.pr-roll'),
    T('Play, and a paragraph at a time', 'Play starts and stops the scroll without a take. ▲ and ▼ move back and on a paragraph. ⚑ marks the line being read with the timecode (F): a fluffed word, a line to do again.', '.pr-play', '.pr-prev', '.pr-next', '.pr-flag'),
    T('Speed and size', 'Words a minute: the scroll keeps that pace at any text size. − and + (or ← → ↑ ↓) change it; the slider for big changes. A− and A+ change the text size. While it runs with the bar away, − and + wait in the bottom corner.', '.pr-speed', '.pr-size'),
    T('Outline, mirror and Edit', '≡ is the outline: chapters, headings and lines, tap one to go there. ⇋ mirrors the script for beam-splitter glass. ✎ opens Edit.', '.pr-outline-btn', '.pr-mirror-btn', '.pr-edit-btn'),
    T('Voice', '🎙 makes the script follow the talent’s voice instead of a set speed (V), and hears voice commands while it plays where they are on. The first time it says where the sound goes: the browser’s speech recognition, Google’s in Chrome, Microsoft’s in Edge, Apple’s in Safari. Vdex keeps nothing.', '.pr-voice'),
    T('The controls', 'They slide out when the prompter opens, with the script behind showing each change, and slide away as soon as it prompts. ☰ Controls brings them back; Escape puts them away.', '.pr-panel', { before: prPanel(true) }),
    T('Four tabs, and a search', 'Essentials: speed, size, the pointer, mirror, countdown and looks, then takes and timecode, the guide, speed options and text. Look: the colours and theme. Script: chapters, import, how it shows, finding a line. Controls: how it is driven, pedal keys, the remote, scrolling, shortcuts and voice. Search finds any setting; ☆ pins a section to the top of Essentials.', '.pr-panel .pr-tabs', { before: prPanel(true) }),
    T('Essentials', 'What is changed most, always open: kept on this device.', '.pr-panel [data-section="essentials"]', { before: prShow('essentials') }),
    T('Pedal / remote keys', 'Teach a foot pedal, a clicker or a gamepad any action: tap Learn and press its button. No permission is asked for.', '.pr-panel [data-twirl="keys"]', { before: prShow('controls', 'keys') }),
    T('Edit', 'The whole script as text, a line for each paragraph; § at the start of a line makes it a chapter. Lines you don’t change keep their notes and marks. ▶ Prompt saves it and goes back.', '.pr-mode-edit', { before: prPanel(false) }),
    C('Keys', 'Space plays and pauses. Page Down and Page Up move a paragraph, { } a chapter, ← → ↑ ↓ change the speed, + − the size, R rolls and cuts, F marks the line, Shift F is full screen, M mirrors, E edits, V is voice, G and N rate a take just cut, and Esc closes. ? lists them all.'),
    T('Close', '✕ or Esc (the first Esc puts the controls away). A take rolled here in free run ends with the prompter; in record run it stays rolling until Cut on the log.', '.pr-close', { before: prPanel(false) }),
  ] },
  tcremote: { name: 'The prompter’s remote', page: null, sheet: true, root: () => document.querySelector('.pr-remote'), steps: [
    T('A remote', 'The prompter is on the other screen: the linked device, or the window on a second screen. This is its remote; takes and marks are logged here and reach the other device with the log.', '.pr-title'),
    T('Where it is', 'Whether it is rolling, counting down, running or paused, and how long is left to read.', '.pr-rstatus'),
    T('Roll and Cut', 'Roll logs a take, counts down and starts the script there; Cut stops it, logs the take’s length and asks whether it was good. A take that starts below the first line is a pickup from that line.', '.pr-rpad .pr-roll'),
    T('The rest of the buttons', 'Play and pause, back and on a paragraph, ⚑ to mark the line being read, 🎙 to have the script follow the talent’s voice (heard by this device’s microphone), the speed and the text size, all on the other screen.', '.pr-rpad'),
    T('The script', 'The line being read is lit and follows the scroll. Tap any line to send the prompter there.', '.pr-rlist'),
    T('Its controls', 'The other screen’s own controls, under Essentials, Look, Script and Controls: the speed, the text, the look, the reading line, chapters and finding a line there, the countdown and scrolling.', '.pr-settings'),
    C('Keys', 'A clicker or keyboard on this device drives it too: Space plays and pauses, Page Down and Page Up move a paragraph, ← → and ↑ ↓ the speed, R rolls and cuts, F marks, G and N rate the take just cut.'),
    T('Close', '✕ closes the remote and the prompter on the other screen. A take rolled from it in free run ends with it; in record run it stays rolling until Cut on the log.', '.pr-close'),
  ] },
  favs: { name: 'Favourites', page: null, sheet: true, steps: [
    T('Your favourites', 'What is in your bar, in its order. ▲ and ▼ move one, ✕ takes it out. The bar is under the top bar on a wide screen and along the bottom on a phone; swipe it, or turn the mouse wheel on it, when it holds more than fits.', '.fav-rows', '.fav-none'),
    T('Add to it', 'Tap a page, something new or a single section to add it, and again to take it out. From then on the ☆ in the bar does the same for the page you are on.', '.fav-set'),
    C('Whose list it is', 'Yours alone. With cloud storage linked it is the same on all your devices; otherwise it stays on this one. In a team you have another list, which your teammates cannot see. The line at the top says where the one shown goes.'),
  ] },
  tcexport: { name: 'Timecode: exporting notes', page: null, sheet: true, steps: [
    T('Text or spreadsheet', 'Share as text for anyone, or as a spreadsheet (CSV) with the timecode, the note, the script line and the time it was captured, for the edit suite.', '.sheet-body'),
    T('Markers for the edit', 'A file for Avid Media Composer, DaVinci Resolve, Premiere Pro or Final Cut Pro, with every note that has the camera’s timecode as a marker there: takes with their rating, ⚑ marks, notes, and the script line each is pinned to. Under each, where to import it.', '.tc-markers'),
  ] },
  venues: { name: 'Venues', page: 'venues', steps: [
    T('Places you shoot', '+ Add saves a venue: address, map pin, contact, equipment rules, permit needs, access, parking, power and the nearest hospital.', '#venues .page-head', '.page-head'),
    T('Find a venue', 'Search by name or address.', '#venues .search', '.search'),
    T('A venue', 'Tap one for its map, rules and details. Bookings at a venue warn when your kit breaks a rule, and the call sheet carries its access notes.', '#venues .list', '.list'),
    T('Map', 'Opens directions in your maps app.', '.minimap'),
    T('Equipment rules', 'What is allowed, needs approval or is not allowed here: tripods, lighting, haze, drones…', '.perm-chips'),
    T('Details', 'Permits and insurance, access and logistics, contact. Edit to change them, and note when the rules were last confirmed.', '.kv.card'),
  ] },
};

// Which tutorial fits what is on screen.
export function currentContext() {
  const q = s => !!document.querySelector(s);
  const page = (window.logiPage && window.logiPage()) || 'bookings';
  const sheets = document.querySelectorAll('.sheet[aria-label]'), title = sheets.length ? sheets[sheets.length - 1].getAttribute('aria-label') : '';
  const bySheet = { 'Sync timecode': 'tcsync', 'Link another device': 'tclink', 'Add script': 'tcimport', 'Replace script': 'tcimport', 'Export notes': 'tcexport', 'Favourites': 'favs' }[title];
  if (bySheet) return bySheet;
  if (q('.pr-remote')) return 'tcremote';
  if (q('.prompter')) return 'tcprompt';
  if (page === 'bookings') return q('.money-page') ? 'money' : q('.cs-page') ? 'callsheet' : q('.sb-page') ? 'strips' : q('.bk-detail') ? 'booking' : q('.bk-month') ? 'bookings' : 'day';
  if (page === 'tcnotes') return q('.tc-log-head') ? 'tclog' : 'tcnotes';
  return TUTORIALS[page] ? page : 'around';
}
export const stepsFor = key => { const t = TUTORIALS[key]; return t.dynamic ? t.dynamic() : t.steps; };
// In a team, the set-up walkthrough, the two courses and their practice job and log run in the person's own Vdex
// (docs/organisations-design.md §5.3): never a sample or practice record in the team's. Asked first; → true once the
// person's own Vdex shows (at once when it does already, or when teams are not on this device).
export function personalFirst(what) {
  const T = window.vdexTeam, sp = store.spaceShown ? store.spaceShown() : null;
  if (!T || !sp) return Promise.resolve(true);
  return new Promise(res => {
    let going = false;
    const s = sheet('Switch to My Vdex?', h('div', { class: 'stack org-personal-first' },
      h('p', null, `${what} runs in your own Vdex, not in your team’s, so nothing it makes or changes reaches your team.`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => { going = true; s.close(); Promise.resolve(T.show('personal')).then(ok => res(ok === true), () => res(false)); } }, 'Switch to My Vdex'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Not now'))), { onClose: () => { if (!going) res(false); } });
  });
}
// The set-up walkthrough (the first-run tour, and Take the tour again): remembered as seen when it ends.
export async function openSetup(from = 0) {
  if (!(await personalFirst('The set-up walkthrough'))) return undefined;
  const steps = stepsFor('setup');
  return run(steps, { remember: true, from, footer: (n, stop) => (steps[n] && steps[n].footer ? steps[n].footer(stop) : null) });
}

// A page's walkthrough points at the page, so it never runs over a sheet that has no tutorial of its own (the ? in the
// header of a form, of Set a PIN, of the sign-in sheet): its spotlight would land on that sheet's fields, with words
// about something else. The chooser opens instead, and whatever is picked there closes the sheet first (overForm).
export function openTutorial(key = currentContext()) {
  const t = TUTORIALS[key]; if (!t) return;
  if (!t.sheet && document.querySelector('.sheet-back')) return openChooser();
  const steps = stepsFor(key);
  if (!steps.length) return toast('Nothing to show here yet');
  run(steps, { root: t.root || (t.sheet ? topSheet : null), footer: (n, stop) => n === 0 && !t.sheet && [h('button', { class: 'btn ghost small', onclick: () => { stop(); openChooser(); } }, 'Other pages…'), key.startsWith('tc') && h('button', { class: 'btn ghost small', onclick: () => { stop(); openTcGuide(); } }, icon('book'), ' Guide'), (key === 'money' || key === 'moneycourse') && h('button', { class: 'btn ghost small', onclick: () => { stop(); openMoneyGuide(); } }, icon('book'), ' Guide')] });
}

// Reaches a page (and, for a booking, a call sheet or money, the first booking) before running its tutorial.
async function reach(key) {
  const t = TUTORIALS[key];
  const click = sel => { const el = document.querySelector(sel); if (el) { el.click(); return true; } return false; };
  // A course works on a practice job or a practice log that it makes: while Vdex is read-only it can make neither, and
  // would pass over every card about it without a word. It says so instead, as the set-up walkthrough does.
  if (t.course && !(await personalFirst('This walkthrough'))) return false;
  if (t.course && !store.canChangeQuietly()) { toast('This walkthrough works on a practice job or log, which Vdex cannot make while it is read-only. The 📖 guides can be read meanwhile.'); return false; }
  if (t.page) { await window.logiGo?.(t.page); await wait(650); }
  if (key === 'tcnotes' && document.querySelector('.tc-log-head')) { click('.tc-log-head .btn.ghost.small'); await wait(300); }
  if (key === 'tclog' && !document.querySelector('.tc-log-head')) { if (!click('#page .list .card.tap')) { toast('Create a log first with + New log, then open the menu and tap Tutorial for this page inside it.'); return false; } await wait(350); }
  if (['bookings', 'booking', 'callsheet', 'money', 'day', 'strips'].includes(key)) {
    // from wherever the Bookings page is, go back to the calendar in the view chosen with its buttons (.bk-home: the
    // page with its heading and tools, in any view, Day included) first
    for (let i = 0; i < 3 && !document.querySelector('.bk-home'); i++) { if (!(click('.cs-page .page-head button') || click('.money-page .page-head button') || click('.sb-page .page-head button') || click('.bk-detail .page-head button') || click('.bk-dayview .page-head .back-btn') || click('button.btn.ghost.small'))) break; await wait(300); }
    if (key === 'bookings') return true;
    if (key === 'day') { if (!document.querySelector('.bk-home.bk-mode-day')) { click('.bk-home .cal .day.today') || click('.bk-home .cal .day.has') || click('.bk-home .cal .day') || click('.bk-home .bk-grid-head'); await wait(300); } return true; }
    if (!(click('.bk-home h3 + .list .card.tap') || click('.bk-home .list .card.tap'))) { toast('Add a booking first, then open this tutorial from the booking.'); return false; }
    await wait(350);
    if (key === 'callsheet') { openTw('callsheet')(); click('#bk-callsheet .twirl-body button'); await wait(350); }
    if (key === 'strips') { openTw('strip')(); click('#bk-strip .sb-open2'); await wait(600); }
    if (key === 'money') { click('#bk-money button'); await wait(350); }
  }
  return true;
}
// The two courses, the set-up walkthrough and the practice job close every open sheet on their way (closeSheets above):
// they need the page itself. Reached through the ? in a form's header (then Other pages…, or a guide), that would take
// the form with it, and what was typed in it, without a word. So before one of them starts from the sheet `sh` over
// such a form, a sentence says what would be closed, and the person chooses: back to the form, or on without it.
// what: how the sentence names the thing about to start. go: starts it. A form here is a sheet with something to type
// into. The same is asked for a sheet that holds work without a box to type in: one that a tap beside it does not
// close (data-keeps, set by sheet() in js/util.js: the Import sheet with its columns set), and the preview of a shared
// link (.add-preview), whose link is no longer waiting once it is shown and would have to be opened again. A sheet
// that only holds switches and lists that take effect as they are set has nothing to lose.
const TYPED = 'form, textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])';
function overForm(sh, what, go) {
  const under = [...document.querySelectorAll('.sheet-back')].filter(b => !b.contains(sh.el) && (b.hasAttribute('data-keeps') || b.querySelector(TYPED + ', .add-preview')));
  if (!under.length) { sh.close(); return closeSheets().then(go); } // nothing to lose: whatever else is open (text size, an explanation) closes too, since what starts needs the page
  const top = under[under.length - 1], name = top.querySelector('.sheet').getAttribute('aria-label') || 'the form', typed = !!top.querySelector(TYPED);
  // Going back puts the focus on the first box or list in it that can be seen (a file chooser kept out of sight is
  // not one), else on its first button.
  const seen = sel => [...top.querySelectorAll(sel)].find(el => el.offsetParent !== null && !el.disabled);
  const first = () => seen('.sheet-body input:not([type=hidden]), .sheet-body textarea, .sheet-body select') || seen('.sheet-body button') || top.querySelector('.sheet-tools button');
  const ask = sheet(typed ? 'A form is still open' : `“${name}” is still open`, h('div', { class: 'stack' },
    h('p', null, typed ? `${what} closes “${name}”, and anything typed in it that is not saved would be lost.` : `${what} closes “${name}”, and what was entered or chosen in it would be lost.`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { ask.close(); sh.close(); first()?.focus(); } }, typed ? 'Back to the form' : 'Back to it'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => { ask.close(); sh.close(); await closeSheets(); go(); } }, 'Close it and carry on'))));
}
export function openChooser() {
  // Every entry needs the page itself: the sheets under this one are closed first, after asking when one holds work.
  const start = key => () => overForm(sh, 'This walkthrough', async () => { if (await reach(key)) openTutorial(key); });
  const body = h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'A short walkthrough of any page. Each one highlights the boxes on that page with a line about what they do.'),
    h('div', { class: 'list' }, ...Object.entries(TUTORIALS).filter(([, t]) => !t.sheet && !t.hidden).map(([key, t]) => h('button', { class: 'card tap', type: 'button', onclick: start(key) }, h('strong', null, t.name)))),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', onclick: () => { sh.close(); openTcGuide(); } }, icon('book'), ' Timecode guide'), h('button', { class: 'btn ghost small', onclick: () => { sh.close(); openMoneyGuide(); } }, icon('book'), ' Quotes & invoices guide'), h('button', { class: 'btn ghost small', onclick: () => overForm(sh, 'The set-up walkthrough', () => startTour()) }, icon('tour'), ' The set-up walkthrough again')));
  const sh = sheet('Tutorials', body);
}

/* ------------------------------ the timecode guide ------------------------------ */
// A read-through of the whole job, for the section new users find hardest. Opened from the 📖 button on the
// timecode page, from the tutorials chooser, and from the timecode walkthroughs.
const GUIDE = [
  ['What timecode is, and why notes need it', ['A camera stamps every frame with a running clock: hours, minutes, seconds and frames, written 01:04:22:15. The editor sees that same stamp on every clip. A note that carries the camera’s timecode therefore points at an exact frame, on any card from any camera, months later.', 'Vdex does not touch the camera. It learns what the camera’s clock says once (the sync), follows it on the phone, and stamps every note with it.']],
  ['Before the shoot', ['One log per camera and per shoot day. Name it so it still makes sense in a year: job, day, camera.', 'Frame rate: the camera’s timecode rate, from its timecode menu, which is not always the recording rate. Most mirrorless and cinema cameras shooting 24p use 23.976; PAL regions use 25; NTSC broadcast uses 29.97. 29.97 and 59.94 come in drop frame (DF, written with a semicolon, 01:04:22;15) and non-drop; the camera menu says which.', 'Mode: free run means the clock always counts, like a wall clock, even between takes; record run means it counts only while recording. Documentary, event and corporate work is usually free run; drama and some camera defaults are record run. On most cameras this lives under a menu called Timecode, TC/UB or TC Setup, as TC Run or Run Mode.', 'A wrong rate or mode is the usual cause of stamps that drift: 23.976 taken as 24 drifts about 3.6 seconds every hour.']],
  ['Syncing', ['Tap Sync on the log. Type the timecode the camera shows and tap Sync at the exact moment it shows that value, or point the phone at the camera’s display and tap Scan. A trick for typing: enter the next round number, say 01:05:00:00, and tap as the camera reaches it. Being a second out matters; the frame does not.', 'The scan takes its reading at the instant you tap, then works out the digits, so a slow read never puts you out. It downloads the text reader the first time, so do that with a connection. Check the digits it read before accepting them.', 'In record run, tick Recording right now? if the camera is rolling while you sync; leave it unticked if the camera is stopped and holding a timecode.', 'Once synced, the sheet shows the timecode the phone expects the camera to show. Compare them now and then, and after lunch, battery changes or the camera being switched off: a second or more of difference means re-sync.', 'Several cameras: one log each, each synced to its own camera. If the cameras are jam-synced to one timecode generator, one sync serves them all; keep a log per camera anyway, for the editor’s sake.']],
  ['During the shoot', ['Type what you see, as it happens: “plane overhead”, “great take”, “boom in shot”. The stamp is taken the moment you start typing, not when you finish, so it is the moment you noticed it. Enter adds the note.', '⏺ Mark now drops a stamp with no words for a fast moment; add the words later by tapping the note.', 'Record run: tap ● Roll as the camera starts and ■ Cut as it stops. The clock pauses between takes and each take is logged with its length.', 'Tap a note’s text to edit it, its timecode to correct it, a quoted line to jump to the script. Notes taken before the sync say unsynced; correct them by hand from the camera’s display.']],
  ['Scripts', ['Add the script to mark lines rather than describe them. Word documents (.docx), PDFs, Final Draft (.fdx), plain text and Fountain files open directly, read on the device; a script in VIDEO and AUDIO columns is read that way, the audio column being what is read. A Google Doc is downloaded as Word, shared to Vdex from the Docs app on your phone, or pasted as text. Try a sample script shows how it works.', 'Tap a line, or press and hold to select words, then Mark to stamp it or Mark + note to stamp it with a note. The badge on the line shows its stamp. Edit line changes a line’s words on set, and its marks stay on it. Replacing the script keeps the notes and their quotes.']],
  ['The teleprompter', ['For scripted pieces to camera. A log’s Prompter view shows how long the script takes to read, with its takes; 📜 Open the prompter puts it full screen. ⋯ More → 📜 Prompter on the logs page goes straight there: pick a script you have used, or add a new one and Vdex makes a log for it.', 'Three buttons at the top run it: ✎ Edit, ▶ Prompt and ☰ Controls. Beside them: the script’s words and how long it takes at this speed, the camera’s timecode, ? for the shortcuts and ⛶ full screen.', 'Edit shows the whole script as text, a line for each paragraph. A line starting with § is a chapter (§ Make chapter turns the line the cursor is in into one). Paste, import a file, clear or save it as .txt from there too. Lines you don’t change keep their notes and ⚑ marks; a line you change keeps its marks; a line you take out lets its marks go, keeping their quote. ▶ Prompt saves it and goes back to the stage.', 'Controls slide out when the prompter opens, with the script behind showing each change, and slide away as soon as it prompts. Four tabs: Essentials (speed, text size, pointer side, mirror, countdown and the looks, then takes and timecode, the reading line, speed options and the text), Look (the colours of the controls and of the script), Script (chapters, import options, the script, how it shows, finding a line) and Controls (which ways of driving it are on, teaching a pedal, clicker or gamepad its keys, the remote and second screen, scrolling features like paragraph jumps, speed presets and a target time, the shortcuts and voice). Search finds any setting, ⊞ ⊟ open and close them all, and ☆ pins a section to the top of Essentials. They belong to the device, so the phone in the rig and the laptop can differ.', 'Tap the text or ▶ to start and stop. Drag the text or scroll it with a mouse wheel or trackpad as on a web page; ▲ and ▼ move a paragraph, { } a chapter, and ≡ shows the outline. Hold a line, or right-click it, to start from it, mark it or edit its words. Drag a pointer to move the reading line over the script; tap it, or right-click the line, for its own menu. While it runs with the bar away, the − and + in the bottom corner change the speed without stopping.', '● Roll starts a take: Vdex logs it, counts down and starts the scroll. ■ Cut stops both, logs the take’s length and asks ★ Good or ✕ No good. A take started below the first line is logged as a pickup from that line. ⚑ marks the line being read: a fluffed word, a line to do again.', 'Clickers and foot pedals work as they are: Space (or a clicker’s blank-screen button) plays and pauses, Page Down and Page Up move a paragraph, ← → and ↑ ↓ change the speed, R rolls and cuts, F marks, Shift F goes full screen, M mirrors, E edits, G and N rate the take just cut, V turns voice on and off, Esc closes. Anything else can be taught under Controls › Pedal / remote keys, with no permission asked.', '🎙 Voice-follow makes the script follow the talent’s voice instead of a set speed, in Chrome, Edge, Safari and the Android app; voice commands (pause, faster, slower, next paragraph and more, after a wake word) work while it plays. The browser’s own speech recognition turns the sound into words, so it goes to Google’s speech service in Chrome, Microsoft’s in Edge, Apple’s in Safari; Vdex records and keeps nothing, and it listens only while the prompter runs.', 'In free run, or before a sync, takes are notes stamped with the timecode of the moment (or the time of day). In record run with a sync, Roll and Cut in the prompter run the log’s clock as its own buttons do.']],
  ['The prompter on another screen', ['A linked device can show the prompter while this one is its remote: link them (🔗 Link device), open the log’s Prompter view and tap 🔗 Prompt on…: the other device opens the prompter (mirrored if it is set so) and this one shows Roll and Cut, play, the lines and the speed, with the script lit where the talent is. Takes and marks are logged on the remote and reach the other device with the log.', 'On a computer, 🖥 Second screen opens the prompter in a window of its own for the monitor in a rig, and this window becomes its remote. Chrome and Edge can put it on the other screen themselves (they ask once); otherwise drag it there and tap ⛶ Fill this screen. The desktop app puts it on the second display, full screen.']],
  ['A phone and a laptop together', ['Link device on both: one shows a code, the other scans it, then they swap. Same Wi‑Fi or hotspot, no internet, no account. The clocks are measured against each other, so stamps from either device agree to a few milliseconds. A laptop without a camera uses Copy code and paste instead.', 'While linked, the open log, its sync, Roll and Cut and every note stay identical on both. The comfortable set-up: the phone by the camera for syncing and quick marks, the laptop for typing.']],
  ['After the shoot', ['Export shares the notes as text for anyone, or as a spreadsheet (CSV) with the timecode, the note, the script line and the time of day it was captured. Editors turn the CSV into markers in their editing software, or simply search it. Send it the same evening, while it is fresh.', 'Markers for the edit makes a file for Avid Media Composer (the Markers window imports it onto the clip or sequence in the monitor), DaVinci Resolve (Timeline Markers from EDL, onto a timeline whose timecode matches the camera’s), Premiere Pro or Final Cut Pro (a sequence or project starting at the camera’s timecode with a marker at each note). Each is written to that editor’s own format; try one on a copy of the project first.', 'Logs travel with your cloud storage like everything else in Vdex, so they are on your computer too.']],
  ['When something looks wrong', ['Stamps are a few seconds out: the frame rate or mode is wrong, or the camera drifted. Fix the rate in ⚙ and re-sync.', 'The clock shows dashes: the log is not synced yet.', 'Notes say unsynced: they were taken before the sync. Tap their timecode to correct them.', 'The phone and the laptop disagree: link them, or sync each to the camera separately.', 'Drop-frame confusion: a timecode with a semicolon is drop frame; set the log to the DF rate and type the semicolon, or let the scan read it.', 'A practice log, with a sync, a few notes and the sample script, lets you try all of this without a camera: Walk me through it below makes one.']],
];
export function openTcGuide() {
  const body = h('div', { class: 'stack tc-guide-body' },
    h('p', { class: 'small muted' }, 'Everything about timecode notes in one read, in the order of a shoot day. Five minutes.'),
    ...GUIDE.map(([head, paras]) => h('section', null, h('h3', null, head), ...paras.map(t => h('p', null, drawn(t))))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: () => overForm(sh, 'This walkthrough', async () => { if (await reach('tccourse')) openTutorial('tccourse'); }) }, icon('learn'), ' Walk me through it'),
      h('button', { class: 'btn ghost', onclick: async () => { sh.close(); const m = await import('./pages/tcnotes.js'); m.openPracticeLog(); } }, icon('whatif'), ' Open the practice log')));
  const sh = sheet('Timecode guide', body);
}

/* ------------------------------ the quotes and invoices guide ------------------------------ */
// The same read-through for money: opened from the Money page, the tutorials chooser and the money walkthroughs.
const MONEY_GUIDE = [
  ['How quotes and invoices work', ['Every booking has one quote and one invoice, under Money in the box that also holds its workflow and budget. A quote goes Draft → Sent → Accepted or Declined; an invoice Draft → Sent → Paid, or Void. The numbers run on from the prefixes and starting numbers under Settings → Work & billing → Quotes & invoices, and nothing is sent anywhere until you send it.', 'Marking a quote sent ticks the Quoted stage of the project checklist; marking the invoice sent, and then paid, ticks the Delivered stage. So the money and the workflow keep each other honest.']],
  ['Before the first quote', ['Set your rates once: the day rate, the hour rate for editing, overtime, and the equipment package per day. They price the lines Vdex suggests. Each crew member’s own rate, per day or per hour, lives on their card in Contacts and prices the crew lines; an hourly rate is quoted for a standard day’s hours per shoot day.', 'Then the tax name and rate, how long quotes stay valid, when invoices fall due, and the payment terms printed on every invoice. Add the ways you like to be paid, so invoices carry Pay buttons, bank details and a QR code.', 'The price list is for the things you charge for again and again: a filming day, a drone day, colour grading, a music licence, rush delivery. It starts from typical freelance rates where you work; change any price to yours, and add your own lines.']],
  ['Making the quote', ['Open the booking, open the Workflow, budget, quote & invoice box, and tap Create next to Quote. ＋ From the booking suggests the lines: a line per shoot day at your day rate, each crew member and hired person at theirs, the equipment package, and the deliverables. ＋ From the price list adds the lines you tick. Edit anything: descriptions, quantities, units, prices, the tax rate, the notes.', 'Save it as a draft. The total, the tax and the validity date are worked out for you.']],
  ['Sending it, and what happens next', ['Print it, Save PDF, or Email client, which addresses the contacts on the booking (on a booking added from a shared link: the person who shared it and the contacts you added yourself). Share, Web page and Copy text cover everything else. Link for the client opens the quote as a web page; the link holds the document itself, so there is no server in between.', 'Then Mark as sent. The quote now counts as quoted and awaiting in the Money overview. When the client agrees, ✅ Accepted records it; if not, Edit lets you mark it Declined.']],
  ['From quote to invoice', ['Switch to the Invoice tab on the same page. ＋ From the quote copies the accepted lines; ＋ From hours logged bills the shoot days, editing hours and overtime the clock recorded, at your rates; ＋ From the booking suggests again. A deposit already paid goes in the Already paid field.', 'Mark as sent when it has gone out. The due date comes from your Invoices due in setting; past it, unpaid, the invoice shows overdue everywhere.']],
  ['Getting paid', ['Every invoice carries a Pay button for each way to pay that has a link (PayPal, Venmo, Cash App, a payment page, UPI), with the balance and the invoice number filled in, plus bank details with a QR code and your own instructions. The client’s link shows the same buttons on the web page.', 'As money arrives, tap Record a payment: the date, the amount and how it came. Part payments show the balance still due; the last one marks the invoice Paid, or tap ✅ Paid in full.']],
  ['Late payers', ['An invoice past its due date shows overdue on the booking, in the overview and in a reminder at start-up. Send a reminder opens an email to the client with the link and the balance. Change the due date with Edit if you agreed more time.']],
  ['The overview, and the accountant', ['Bookings → More → 💰 Money shows what is invoiced and unpaid, overdue, quoted and awaiting, and paid this year, and lists every booking that has a quote or an invoice. Invoices (CSV) exports them as a spreadsheet for the accountant, with a licence.']],
];
export function openMoneyGuide() {
  const body = h('div', { class: 'stack tc-guide-body money-guide-body' },
    h('p', { class: 'small muted' }, 'Quotes and invoices in one read, in the order of a job: from setting your rates to the accountant’s spreadsheet. Five minutes.'),
    ...MONEY_GUIDE.map(([head, paras]) => h('section', null, h('h3', null, head), ...paras.map(t => h('p', null, drawn(t))))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: () => overForm(sh, 'This walkthrough', async () => { if (await reach('moneycourse')) openTutorial('moneycourse'); }) }, icon('learn'), ' Walk me through it'),
      h('button', { class: 'btn ghost', onclick: () => overForm(sh, 'Opening the practice job', () => toPracticeJob()) }, icon('template'), ' Open the practice job')));
  const sh = sheet('Quotes & invoices guide', body);
}
