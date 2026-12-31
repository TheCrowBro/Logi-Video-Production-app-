// Vdex for Organisations: a person's own calendar feed (B4c, idea 17; docs/organisations-design.md §15.16). A calendar
// app (Google, Apple, Outlook) cannot open what a team's devices seal, so a feed is a copy, in plain text, that this
// device writes to the team's server (cloudflare/org/feeds.mjs) for the app to fetch by a private address. It is the
// person's own choice: off until they turn it on, after a warning that says the server and the calendar app can read
// it; of their own work only (the team's bookings with their crew card on them, the hire rows with their address, a
// freelancer's or guest's bookings shared with them, and their own unavailable days and holds where the team keeps them);
// and with only the fields they pick. By default each event says just "Booked" and its times; the booking's title, its
// place, their call time, its notes and their holds are each a choice. The address's secret is shown to this device
// once and kept on it (the server keeps only a hash); Renew makes a new one and the old address stops; Off deletes the
// feed. While it is on, this device writes it again when what it would say changes, at most every FEED_GAP and
// FEED.putsDay times a day. The team's admin may turn calendar links off for the whole team (teamSet: sent signed, and
// the server then deletes every feed of the team and refuses to make, write or serve one until they are allowed again;
// the card then says so). Loaded with import() only: by js/pages/team.js for the card, and by js/org/shell.js when a
// team opens on a device that keeps a feed.
import { h, toast, icsText, icsFold } from '../util.js';
import { FEED, lockFeedsStop } from './proto.js';
import { flow, act, said, refusedOut, out } from './members.js';
import { ApiError } from './api.js';
import { css } from './where.js';
import { cardOf } from './offboard.js';
import { busyOf } from './avail.js';

export const FEED_GAP = 30 * 60e3;   // (48 writes a day at most: FEED.putsDay)
export const BASE = 'https://vdex.crowmade.app';
const KEY = tid => 'vdex-org-feed:' + tid;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/, CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
// What a feed says, each a choice. Off by default: then an event is "Booked" with its times.
export const FIELD_WORDS = { title: 'The booking’s title', place: 'Its place (venue or address)', call: 'My call time', notes: 'Its notes', holds: 'My unavailable days and holds' };
export const blankFields = () => Object.fromEntries(FEED.fields.map(f => [f, false]));

// This device's copy of the feed's settings: { k (the address's secret), fields, hash (of the text last written), at }.
export function kept(tid) {
  try { const v = JSON.parse(localStorage.getItem(KEY(tid)) || 'null'); return isObj(v) ? { k: typeof v.k === 'string' ? v.k : '', fields: { ...blankFields(), ...(isObj(v.fields) ? v.fields : {}) }, hash: String(v.hash || ''), at: Number(v.at) || 0 } : null; } catch { return null; }
}
function keep(tid, v) { try { if (v) localStorage.setItem(KEY(tid), JSON.stringify(v)); else localStorage.removeItem(KEY(tid)); } catch { /* a private window: the card asks again */ } }
// The address a calendar app subscribes to. On the web, the page's own origin; in the store apps and the desktop app (whose
// origin is the device's own), the public one.
export function addressOf(tid, k, origin = typeof location !== 'undefined' && location.protocol === 'https:' ? location.origin : BASE) {
  return origin + '/org/cal/' + tid + '/' + k;
}
export const webcalOf = address => address.replace(/^https?:/, 'webcal:');

/* ------------------------------------------------ what it says ------------------------------------------------ */
const pad2 = n => String(n).padStart(2, '0');
const utc = d => d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) + 'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + '00Z';
// A booking's day and clock time as a wall-clock time, kept in a Date's UTC fields so no device's zone moves it, and
// written floating (no Z): a calendar shows it at the time the booking says, as the app does (B4c, after review).
const local = (day, clock) => { const [y, m, d] = day.split('-').map(Number), [hh, mm] = clock.split(':').map(Number); return new Date(Date.UTC(y, m - 1, d, hh, mm)); };
const floating = d => utc(d).slice(0, -1);
const nextDay = day => { const [y, m, d] = day.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d + 1)); return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()); };
const dateOnly = day => day.replace(/-/g, '');
const lowOf = v => String(v || '').trim().toLowerCase();
const tag = s => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);

// This person's events, from what this device holds: [{ uid, day, end (last day), start, finish, title, place, call, notes,
// cancelled, tentative }]. `me`: { mid, name, email, crew } (their member entry); `shared`: a freelancer's or guest's bookings.
export function itemsOf(db, me, { shared = null } = {}) {
  const out = [];
  if (!me) return out;
  const crew = Array.isArray(db.crew) ? db.crew : [], venues = Array.isArray(db.venues) ? db.venues : [];
  const card = cardOf(crew, me), email = lowOf(me.email), name = lowOf(me.name);
  const add = (b, call, id) => {
    if (!isObj(b) || !DAY.test(String(b.date || ''))) return;
    const v = b.venueId ? venues.find(x => x && x.id === b.venueId) : null;
    const place = String(b.address || (v && (v.address || v.name)) || (isObj(b.venue) ? b.venue.address || b.venue.name : '') || '').replace(/\s*\n\s*/g, ', ');
    out.push({ uid: 'vdex-feed-' + tag(id || b.id) + '@vdex.app', day: b.date, end: DAY.test(String(b.endDate || '')) && b.endDate > b.date ? b.endDate : b.date,
      start: CLOCK.test(String(b.start || '')) ? b.start : '', finish: CLOCK.test(String(b.end || '')) ? b.end : '', title: String(b.title || ''), place,
      call: CLOCK.test(String(call || '')) ? call : '', notes: String(b.notes || ''), cancelled: b.status === 'Cancelled', tentative: b.status === 'Enquiry' });
  };
  if (Array.isArray(shared)) {   // (a freelancer or guest: the shared bookings they are on the crew of, by name; not those shared for information: B4c, after review)
    for (const b of shared) { const c = name ? (Array.isArray(b.crew) ? b.crew : []).find(x => x && lowOf(x.name) === name) : null; if (c) add(b, c.call, b.id); }
  } else {
    for (const b of Array.isArray(db.bookings) ? db.bookings : []) {
      if (!isObj(b)) continue;
      if (card && Array.isArray(b.crew) && b.crew.includes(card)) { add(b, (b.crewCall || {})[card], b.id); continue; }
      const hire = email && Array.isArray(b.hires) ? b.hires.find(r => isObj(r) && lowOf(r.email) === email) : null;
      if (hire) add(b, (b.crewCall || {})[hire.id], b.id);
    }
  }
  return out;
}
// Their unavailable days and holds (B4b's records, `availability`, where the team keeps them: none, none here), busy as
// B4b counts it (js/org/avail.js busyOf): time off asked for only once its request is approved (`approved(id)`: the
// request's state, js/org/approvals.js stateNow), so an approval or a withdrawal changes the text and the watcher writes it.
export function holdsOf(db, mid, approved = () => '') {
  const r = (Array.isArray(db.availability) ? db.availability : []).find(x => isObj(x) && x.id === mid), out = [];
  for (const d of r && Array.isArray(r.days) ? r.days : []) if (isObj(d) && busyOf(d, approved) && DAY.test(String(d.from || ''))) out.push({ uid: 'vdex-feed-hold-' + tag(d.id || d.from) + '@vdex.app', day: d.from, end: DAY.test(String(d.to || '')) && d.to >= d.from ? d.to : d.from, part: d.part === 'am' || d.part === 'pm' ? d.part : '' });
  return out;
}

// The feed's text: a calendar of their events, with only the chosen fields, within FEED.events and FEED.bytes (the
// soonest kept: from a month ago on).
export function icsOf({ items = [], holds = [] }, fields = blankFields(), { name = 'Vdex: my team work', now = new Date(), today = null } = {}) {
  const t0 = today || new Date(now.getTime() - 31 * 86400e3).toISOString().slice(0, 10), stamp = utc(now);
  const evs = [];
  for (const e of items) {
    if (e.end < t0) continue;
    const lines = ['BEGIN:VEVENT', 'UID:' + e.uid, 'DTSTAMP:' + stamp];
    if (e.start) { const a = local(e.day, e.start); let b = local(e.end, e.finish || e.start); if (b <= a) b = new Date(a.getTime() + (e.finish ? 86400e3 : 3600e3)); if (e.finish && b - a > 86400e3 * 62) b = new Date(a.getTime() + 3600e3); lines.push('DTSTART:' + floating(a), 'DTEND:' + floating(b)); }
    else lines.push('DTSTART;VALUE=DATE:' + dateOnly(e.day), 'DTEND;VALUE=DATE:' + dateOnly(nextDay(e.end)));
    lines.push('SUMMARY:' + icsText(fields.title && e.title ? e.title : 'Booked'));
    if (fields.place && e.place) lines.push('LOCATION:' + icsText(e.place));
    const desc = [fields.call && e.call ? 'Call ' + e.call : '', fields.notes && e.notes ? e.notes : ''].filter(Boolean).join('\n');
    if (desc) lines.push('DESCRIPTION:' + icsText(desc));
    lines.push('STATUS:' + (e.cancelled ? 'CANCELLED' : e.tentative ? 'TENTATIVE' : 'CONFIRMED'), 'TRANSP:OPAQUE', 'END:VEVENT');
    evs.push({ day: e.day, lines });
  }
  if (fields.holds) for (const d of holds) {
    if (d.end < t0) continue;
    evs.push({ day: d.day, lines: ['BEGIN:VEVENT', 'UID:' + d.uid, 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + dateOnly(d.day), 'DTEND;VALUE=DATE:' + dateOnly(nextDay(d.end)),
      'SUMMARY:' + icsText('Not available' + (d.part ? (d.part === 'am' ? ' (morning)' : ' (afternoon)') : '')), 'TRANSP:OPAQUE', 'END:VEVENT'] });
  }
  evs.sort((a, b) => a.day.localeCompare(b.day));
  const head = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vdex//Team feed//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(name), 'X-PUBLISHED-TTL:PT1H', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
  const te = new TextEncoder(), end = 'END:VCALENDAR\r\n';
  let text = head.map(icsFold).join('\r\n') + '\r\n', n = 0;
  for (const e of evs) {
    if (n >= FEED.events) break;
    const chunk = e.lines.map(icsFold).join('\r\n') + '\r\n';
    if (te.encode(text + chunk + end).length > FEED.bytes) break;
    text += chunk; n++;
  }
  return text + end;
}
// The text this device would write now for its person in team T (the team's name only with the titles: by default the
// feed names no one).
export function textFor(T, fields) {
  const db = T.db || {}, mid = (T.me && T.me.mid) || '', me = mid && T.member ? T.member(mid) : null, role = (T.me && T.me.role) || '';
  const shared = (role === 'freelancer' || role === 'guest') && T.shared ? T.shared() : null;
  const ap = T._ && typeof T._.apprState === 'function' ? T._.apprState : () => '';
  return icsOf({ items: itemsOf(db, me, { shared }), holds: holdsOf(db, mid, ap) }, fields, { name: fields.title && T.name ? 'Vdex: ' + T.name : 'Vdex: my team work' });
}
const hashOf = s => { let a = 5381; for (let i = 0; i < s.length; i++) a = ((a * 33) ^ s.charCodeAt(i)) >>> 0; return a.toString(36) + ':' + s.length; };
// Without its DTSTAMP lines, so a write is only for a change.
const sameAs = text => hashOf(text.replace(/\r\nDTSTAMP:[0-9TZ]+/g, ''));

/* ------------------------------------------------ the server ------------------------------------------------ */
const req = (T, body) => T._.req('feed', body ? { body } : {});
export async function look(T) { return (await req(T)).feed; }
// The ticked fields as names, and back (the server keeps the names: every device of the person writes the same).
const namesOf = fields => FEED.fields.filter(f => fields && fields[f]);
const fieldsFrom = names => Object.fromEntries(FEED.fields.map(f => [f, Array.isArray(names) && names.includes(f)]));
// This device's copy of what the feed shows, brought in line with the server's (the card's look, a refused write).
export function adopt(T, names) {
  const v = kept(T.tid); if (!v || !Array.isArray(names)) return false;
  const fields = fieldsFrom(names); if (namesOf(v.fields).join() === namesOf(fields).join()) return false;
  keep(T.tid, { ...v, fields, hash: '' }); return true;
}
// Write the feed's text now (when it differs from the last written, or `force`): true when written. `set`: these fields
// are the feed's choice from now on; without it, a write with another device's newer choice is refused (`conflict`, with
// that choice), and this device takes it and writes again with it.
export async function put(T, { force = false, set = false } = {}) {
  for (let i = 0; i < 2; i++) {
    const v = kept(T.tid); if (!v || !v.k) return false;
    const text = textFor(T, v.fields), hash = sameAs(text);
    if (!force && hash === v.hash) return false;
    try { await req(T, { do: 'put', text, fields: namesOf(v.fields), ...(set ? { set: true } : {}) }); }
    catch (e) { if (i || !(e instanceof ApiError) || e.code !== 'conflict' || !e.body || !adopt(T, e.body.fields)) throw e; continue; }
    const now = kept(T.tid); if (!now || now.k !== v.k) return true;   // (turned off or renewed while it was written: left as it is now)
    keep(T.tid, { ...now, hash, at: Date.now() });
    return true;
  }
  return false;
}

// While a team is open on a device that keeps a feed: write it again when it would say something new, a little after
// the change, at most every FEED_GAP. → stop()
const live = new WeakSet();
export const watching = T => live.has(T);
export function watch(T) {
  let timer = null, dead = false; live.add(T);
  const soon = () => {
    if (dead || timer) return;
    const v = kept(T.tid); if (!v || !v.k) return;
    const wait = Math.max(5e3, v.at + FEED_GAP - Date.now());
    timer = setTimeout(async () => {
      timer = null; if (dead || (T._ && (T._.shut || T._.locked))) return;   // (closed by the device lock rule, or Vdex locked: nothing goes until it opens, B5d)
      try { await put(T); } catch (e) {
        if (e instanceof ApiError && (e.code === 'not-found' || e.code === 'feeds-off')) { keep(T.tid, null); return; }   // (turned off on another device, or they left, or the team's admin turned calendar links off)
        if (!(e instanceof ApiError)) console.warn('org:', e);
      }
    }, wait);
  };
  const offs = [T.on('change', soon), T.on('sync', soon)];
  soon();
  return () => { dead = true; live.delete(T); clearTimeout(timer); offs.forEach(f => f()); };
}

/* ------------------------------------------------ the card ------------------------------------------------ */
// card(el, team) → destroy(). Every member, freelancer and guest: their own feed.
export function card(el, T) {
  css('people'); css('rates');
  let state = null, dead = false;
  const draw = () => {
    if (dead) return;
    const v = kept(T.tid), here = !!(v && v.k), on = !!(state && state.on), address = here ? addressOf(T.tid, v.k) : '', barred = !!(state && state.teamOff);
    el.replaceChildren(h('section', { class: 'card org-card org-feed', 'aria-labelledby': 'org-feed-h' },
      h('h2', { id: 'org-feed-h' }, 'My calendar feed'),
      h('p', { class: 'muted small', ...(barred ? { 'data-feed-barred': '' } : {}) }, barred ? 'Off. The team’s admin has turned calendar links off for the whole team.' : on ? 'On. Your calendar app reads your own team work from a private address.' : state ? 'Off. Your team work can show in Google, Apple or Outlook calendar, by a private address you subscribe to.' : 'Your team work can show in Google, Apple or Outlook calendar, by a private address you subscribe to.'),
      (state ? !!state.lockStop : lockFeedsStop(T.lock)) && !barred ? h('p', { class: 'small warn', 'data-feed-lock': '' }, 'While the team asks every device to use Vdex’s lock, its admin has stopped calendar links: your calendar app gets nothing new until they let them work again. Your feed and its address are kept, and it is written as before.') : null,   // (B5d: the lock rule's choice, §15.21; the server's look decides, as it is what serves: this device's copy only before it)
      on && here ? [h('div', { class: 'field' }, h('label', { for: 'org-feed-addr' }, 'The address to subscribe to'),
        h('input', { id: 'org-feed-addr', type: 'text', readOnly: true, value: address, 'data-feed-addr': '', onfocus: e => e.target.select() })),
        h('p', { class: 'muted small' }, 'Anyone with this address can read what the feed says: keep it to yourself. ' + said2(v))] : null,
      on && !here ? h('p', { class: 'muted small' }, 'It was turned on on another of your devices. Renew it here to see its address (the old address then stops).') : null,
      h('div', { class: 'actions' },
        on ? [here ? h('a', { class: 'btn ghost', href: webcalOf(address), 'data-feed-sub': '' }, 'Subscribe') : null,
          here ? h('button', { class: 'btn ghost', type: 'button', 'data-feed-copy': '', onclick: () => copy(address) }, 'Copy address') : null,
          here ? h('button', { class: 'btn ghost', type: 'button', 'data-feed-change': '', disabled: !!out(T), onclick: () => setup(T, 'change', after) }, 'What it shows…') : null,   // (with no address here, only Renew: B4c, after review)
          h('button', { class: 'btn ghost', type: 'button', 'data-feed-renew': '', disabled: !!out(T), onclick: () => setup(T, 'renew', after) }, 'Renew address'),
          h('button', { class: 'btn ghost', type: 'button', 'data-feed-off': '', onclick: () => off(T, after) }, 'Turn off')]
          : barred ? null : h('button', { class: 'btn ghost', type: 'button', 'data-feed-on': '', disabled: !!out(T) || !state, onclick: () => setup(T, 'on', after) }, 'Turn on…')),
      T.can && T.can('admin') && state ? h('div', { class: 'org-feed-team' },   // (an admin: calendar links for the whole team)
        h('h3', null, 'For the whole team'),
        h('p', { class: 'muted small' }, barred ? 'Calendar links are off for everyone in the team.' : 'Each person in the team may turn on their own calendar feed.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', 'data-feed-team': barred ? 'on' : 'off', disabled: !!out(T), onclick: () => teamAsk(T, !barred, after) }, barred ? 'Allow calendar links again…' : 'Turn calendar links off for the team…'))) : null));
  };
  const said2 = v => (v.at ? 'Last written ' + new Date(v.at).toLocaleString() + '.' : '');
  const after = () => refresh();
  let lookedStop = null;   // (what this device's copy of the rule said at the last look: when it changes, the server is asked again)
  const refresh = async () => { lookedStop = lockFeedsStop(T.lock); try { state = await look(T); if (!state.on || state.teamOff) keep(T.tid, null); else if (state.fields) adopt(T, state.fields); } catch { state = state || null; } draw(); };
  draw(); refresh();
  const offs = [T.on('change', () => { if (!el.isConnected) return; if (state && lockFeedsStop(T.lock) !== lookedStop) refresh(); else draw(); })];
  return () => { dead = true; offs.forEach(f => f()); };
}
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Address copied'); } catch { toast('Select the address and copy it'); } }

const WARNING = 'Your team’s work is end-to-end encrypted: no one but your team’s devices can read it. A calendar app cannot open that, so a feed is a copy in plain text: this device writes it to your team’s server, which keeps it readable so that your calendar app (and the company that runs it, such as Google, Apple or Microsoft) can fetch it. It holds only your own bookings and only what you tick below. Anyone who has the address can read it. You can renew the address or turn the feed off at any time; it is deleted when you turn it off or leave the team.';

// Turn on (with the warning), change what it shows, or renew its address.
export function setup(T, how, after = () => {}) {
  if (refusedOut(T)) return null;
  const v = kept(T.tid), fields = { ...(v ? v.fields : blankFields()) };
  if (how === 'change' && !(v && v.k)) { toast('This device does not have the feed’s address: renew it here first.'); return null; }   // (never a silent renew: B4c, after review)
  css('people'); css('rates');
  const F = flow(how === 'on' ? 'Turn on my calendar feed' : how === 'renew' ? 'Renew the address' : 'What my feed shows', { keeps: true });
  const boxes = FEED.fields.map(f => { const i = h('input', { type: 'checkbox', id: 'org-feed-f-' + f, checked: !!fields[f], onchange: () => { fields[f] = i.checked; } }); return h('div', { class: 'field org-feed-check' }, i, h('label', { for: 'org-feed-f-' + f }, FIELD_WORDS[f])); });
  const sure = how === 'on' ? h('input', { type: 'checkbox', id: 'org-feed-sure' }) : null;
  F.step(how === 'renew' ? 'A new address' : 'Your calendar feed',
    how === 'renew' ? h('p', null, 'A new private address is made; the old one stops working at once, so any calendar subscribed to it stops updating. Subscribe again with the new one.') : h('p', { class: 'org-feed-warn', role: 'note' }, WARNING),
    how !== 'renew' ? h('fieldset', { class: 'org-feed-fields' }, h('legend', null, 'Each event shows its days and times, and:'), boxes, h('p', { class: 'muted small' }, 'With none ticked, an event says just “Booked”.')) : null,
    sure ? h('div', { class: 'field org-feed-check' }, sure, h('label', { for: 'org-feed-sure' }, 'I understand that the feed is readable on the server and by my calendar app')) : null,
    act(F, how === 'on' ? 'Turn on' : how === 'renew' ? 'Renew' : 'Save', async () => {
      if (sure && !sure.checked) throw said('Tick that you understand first.');
      let k = v && v.k, chosen = fields;
      if (how !== 'change') {
        const r = await req(T, how === 'on' ? { do: 'on', fields: namesOf(fields) } : { do: 'renew' });
        k = r.k; if (how === 'renew' && r.feed && Array.isArray(r.feed.fields)) chosen = fieldsFrom(r.feed.fields);   // (renewed: what it shows stays the feed's own)
      }
      keep(T.tid, { k, fields: chosen, hash: '', at: 0 });
      try { await put(T, { force: true, set: how !== 'renew' }); } catch (e) { if (!(e instanceof ApiError) || e.code !== 'busy-day') throw e; toast('Saved. The feed is written again tomorrow: it was written often today.'); }
      if (window.logiHook) window.logiHook('feed-watch');   // (kept up to date from now on, while the team is open: the shell's watcher, once)
      F.close(); after();
      toast(how === 'on' ? 'Your calendar feed is on' : how === 'renew' ? 'A new address is ready' : 'Saved');
    }));
  return F;
}
// The team's admin: calendar links off for the whole team (every feed deleted on the server, none made, written or
// served), or allowed again (each person may turn theirs on again; nothing comes back by itself). Sent signed by this
// device, as the keeping choices are.
export async function teamSet(T, off) {
  const at = Date.now(), r = await req(T, { do: 'team', off, at, sig: await T._.me.sign('feeds', { t: T.tid, off, at }) });
  if (off) keep(T.tid, null);
  return r.feed;
}
export function teamAsk(T, off, after = () => {}) {
  if (refusedOut(T)) return null;
  css('people'); css('rates');
  const F = flow(off ? 'Turn calendar links off' : 'Allow calendar links again', { keeps: true });
  F.step(off ? 'For the whole team' : 'Allow calendar links again',
    h('p', null, off ? 'No one in the team will be able to turn on a calendar feed. Every feed people have turned on is deleted from the team’s server at once, and their calendar apps stop updating. You can allow them again later: each person then turns theirs on again if they want to.' : 'Each person in the team may then turn on their own calendar feed again, if they want to. None comes back by itself.'),
    act(F, off ? 'Turn off for everyone' : 'Allow', async () => {
      await teamSet(T, off);
      F.close(); after();
      toast(off ? 'Calendar links are off for the team, and every feed is deleted' : 'Calendar links are allowed again');
    }));
  return F;
}
export async function off(T, after = () => {}) {
  try { await req(T, { do: 'off' }); keep(T.tid, null); toast('Your calendar feed is off, and deleted'); } catch (e) { toast(e instanceof ApiError && e.code === 'offline' ? 'You are offline: turn it off once you are back online.' : 'It could not be turned off just now. Try again.'); }
  after();
}
