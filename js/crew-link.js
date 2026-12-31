// "Share with crew": the shoot's practical details packed into a link, as the client's invoice link is, so no server
// is involved and nothing is stored online. What goes in is listed field by field below: prices, rates, budgets,
// quotes, invoices, kit values and booking notes are never copied in, whatever is ticked. Loaded on first use.
import { h, sheet, toast, fmtShort } from './util.js';
import { icon } from './icons.js';
import { byId, endOf, usedQty } from './store.js';
import { callSheetData } from './callsheet.js';
import { TYPES, baseType } from './workflow.js';
import { pack } from './link-pack.js';
import { SITE } from './version.js';
import { boardPlan, hasScheduled, ieOf, dnOf, stripClass, fmtEighths } from './board.js';
import { QR_MAX, QR_LARGE, qrCaution } from './share-data.js';
import { palsOf, linksOf, toLink, linkKey, keyOf } from './palette-core.js';

// What the producer can leave out. Client contacts are off unless chosen: they are the client's details, not the crew's.
export const PARTS = [
  ['client', 'Client name', true], ['crew', 'Crew: names, roles, call times, phone numbers and email addresses', true], ['contacts', 'Client contacts and who is on set', false],
  ['scenes', 'Scenes from the stripboard, by day (no notes)', true], ['colours', 'Colour palettes of the scenes: names and colours (no notes)', true], ['shots', 'Shot list', true], ['kit', 'Equipment list (no values)', true], ['deliverables', 'Deliverables and due dates', true],
  ['rules', 'Venue rules', true], ['notes', 'Call sheet instructions', true],
];
const KEY = 'logi-crew-share';
// In a team (Vdex for Organisations: a team's shell answers window.logiHook), the sheet starts each time from the team's
// sending defaults, which its admin chooses, and a tick changed is for that send only. This device's memory of the ticks
// is the person's own Vdex's, used and changed only there.
const team = () => window.logiHook?.('send-defaults', 'share');
const choices = () => { let saved = team(); if (!saved) { saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* defaults */ } } return Object.fromEntries(PARTS.map(([k, , on]) => [k, typeof saved[k] === 'boolean' ? saved[k] : on])); };
const remember = inc => { if (!team()) try { localStorage.setItem(KEY, JSON.stringify(inc)); } catch { /* fine */ } };
const str = v => (v == null ? '' : String(v));
const person = p => ({ name: str(p.name), role: str(p.role), phone: str(p.phone), email: str(p.email) });
// The colour palettes that go with the scenes: the ones a scheduled scene has, in the booking's own order, so a palette
// made for a scene that is not on a day yet stays at home. → { list, of: strip → its palette's place in the list }.
// The links are put in a Map: a strip's id is looked up as it is, and one called "constructor" finds nothing.
function scenePalettes(b, plan = boardPlan(b)) {
  const links = new Map(Object.entries(linksOf(b))), has = new Set(plan.days.flatMap(d => d.items).filter(x => x.type === 'scene').map(x => links.get(x.id)));
  const list = palsOf(b).filter(p => has.has(p.id)), place = new Map(list.map((p, i) => [p.id, i]));
  return { list, of: x => place.get(links.get(x.id)) };
}

export function crewSnapshot(b, inc = choices()) {
  b = byId('bookings', b.id) || b;
  const d = callSheetData(b), { cs, v } = d;
  const snap = {
    v: 1, kind: 'crew', made: Date.now(),
    ref: str(b.id), // a random id with nothing in it: lets the crew's calendar update the event instead of adding another
    title: str(b.title),
    type: (TYPES.find(t => t[0] === baseType(b.type)) || [, ''])[1], // the built-in type, never the name of the producer's own template
    date: b.date, endDate: endOf(b) > b.date ? endOf(b) : '', start: str(b.start), end: str(b.end),
    producer: [[d.p.name, d.p.business].filter(Boolean).join(' · '), d.p.phone, d.p.email].filter(Boolean).map(str).join(' · '),
    by: { name: str(d.p.name), business: str(d.p.business), phone: str(d.p.phone), email: str(d.p.email) }, // the same details, apart: someone who adds the shoot to their own Vdex gets "Shared by" and the producer as a contact
    call: { general: str(d.generalCall), lunch: str(cs.lunch), wrap: str(d.wrap), breaks: str(d.breaks), dress: str(cs.dress), weather: str(cs.weather), emergency: str(cs.emergency) },
    location: { venue: str(v && v.name), address: str(d.address), access: str(v && v.access), parking: str(v && v.parking), power: str(v && v.power), hospital: str(v && v.hospital), rules: inc.rules ? str(v && v.rules) : '' },
    schedule: d.schedule.map(r => ({ date: str(r.date), time: str(r.time), item: str(r.item) })),
  };
  if (inc.client) snap.client = str(b.client);
  if (inc.crew) snap.crew = d.crew.map(c => ({ ...person(c), call: str(c.call) }));
  if (inc.contacts) { snap.contacts = (b.stakeholders || []).map(person); snap.onSet = str(cs.attendees); }
  if (inc.scenes) {
    // Palettes go only with the scenes, and only when ticked: each as its name and where it sits on the colour wheel
    // (toLink: never its note), with a key (linkKey, made from its id: never the id; one that came here from someone
    // else's link goes on with the key it came with, so a third person still finds it after this booking's record of it
    // was remade), by which whoever added an earlier
    // link finds the palette again whatever was changed on it. A scene names its palette by its place in that list.
    // A booking without palettes makes the very snapshot it made before there were any.
    const plan = boardPlan(b), pals = inc.colours ? scenePalettes(b, plan) : null, palOf = x => { const i = pals ? pals.of(x) : undefined; return i === undefined ? {} : { pal: i }; };
    snap.scenes = plan.days.filter(d => d.items.some(x => x.type === 'scene')).map(d => ({ n: d.n, date: str(d.date), pages: fmtEighths(d.eighths), items: d.items.map(x => (x.type === 'scene' ? { scene: str(x.scene), ie: ieOf(x), set: str(x.set), tod: str(x.tod) || dnOf(x).toUpperCase(), desc: str(x.desc), cast: x.cast.map(str), pages: fmtEighths(x.eighths), kind: stripClass(x), ...palOf(x) } : { banner: str(x.text) })) }));
    if (pals && pals.list.length) snap.palettes = pals.list.map(p => { const key = (p.linked === true && keyOf(p)) || linkKey(p.id); return { ...toLink(p), ...(key && { key }) }; });
  }
  if (inc.shots) snap.shots = (b.shots || []).map(s => ({ text: str(s.text), done: !!s.done }));
  if (inc.kit) snap.kit = (b.gear || []).map(id => byId('gear', id)).filter(Boolean).map(g => ({ name: str(g.name), cat: str(g.category), qty: usedQty(b, g.id) }));
  if (inc.deliverables) snap.deliverables = (b.deliverables || []).map(x => ({ name: str(x.name), duration: str(x.duration), due: str(x.due), status: str(x.status) }));
  if (inc.notes) snap.notes = str(cs.notes);
  return snap;
}

const siteBase = () => (window.vdexDesktop || !/^https?:$/.test(location.protocol) ? SITE : new URL('./', location.href).href);
export async function crewLink(b, inc) { return siteBase() + 'crew.html#' + await pack(crewSnapshot(b, inc)); }

export function openCrewShare(b) {
  const inc = choices();
  const area = h('textarea', { class: 'share-link', readonly: true, rows: 4, 'aria-label': 'Link for the crew' });
  const mail = h('a', { class: 'btn ghost' }, icon('mail'), ' Email the crew');
  const preview = h('a', { class: 'btn ghost small', target: '_blank', rel: 'noopener' }, 'Open preview');
  const qrBox = h('div', { class: 'share-qr' });
  const qrNote = h('p', { class: 'small muted share-qr-note', style: 'text-align:center' });
  const scanIt = 'Crew can scan this to open it on their phone'; // a long link's code is drawn larger, and says when Vdex's own scanner may not read it
  let url = '', seq = 0;
  // While a new link is being made, nothing offers the old one: after unticking a part, the old link still has it.
  const clear = () => { url = ''; area.value = ''; preview.removeAttribute('href'); mail.removeAttribute('href'); qrBox.replaceChildren(); qrNote.hidden = true; acts.forEach(x => { x.disabled = true; }); };
  const make = async () => {
    const n = ++seq; clear();
    try { const u = await crewLink(b, inc); if (n !== seq) return; url = u; } catch (e) { if (n === seq) toast('Could not make the link: ' + (e.message || e)); return; }
    area.value = url; preview.href = url; acts.forEach(x => { x.disabled = false; });
    const d = callSheetData(byId('bookings', b.id) || b), emails = d.crew.map(c => str(c.email).trim()).filter(Boolean);
    const subject = `Shoot info: ${b.title} — ${fmtShort(b.date)}`;
    // Very long links do not fit in an email link (some mail apps stop at about 2,000 characters): the link is copied
    // instead, to be pasted into the email.
    const long = url.length > 1700;
    const what = ['times', 'the location', inc.crew && 'who is on', inc.scenes && hasScheduled(byId('bookings', b.id) || b) && 'the scenes for each day', inc.shots && 'what we are shooting'].filter(Boolean), list = what.slice(0, -1).join(', ') + ' and ' + what[what.length - 1];
    const sign = [d.p.name, d.p.business].filter(Boolean).join(' · ');
    const body = `Hi all,\n\nHere is everything for ${b.title} on ${fmtShort(b.date)}${endOf(b) > b.date ? ' to ' + fmtShort(endOf(b)) : ''}: ${list}.\n\n${long ? '[Paste the link here]' : url}\n\nIf plans change I'll send a new link.\n\nThanks${sign ? ',\n' + sign : ''}`;
    mail.href = `mailto:${emails.join(',')}?` + new URLSearchParams({ subject, body }).toString().replace(/\+/g, '%20');
    mail.dataset.long = long ? '1' : '';
    qrBox.classList.toggle('large', url.length > QR_LARGE); qrNote.textContent = [scanIt, qrCaution(url)].filter(Boolean).join('. ');
    if (url.length > QR_MAX) { // too long for a QR code: the link still works by copy, share or email
      const cur = byId('bookings', b.id) || b, big = [inc.scenes && hasScheduled(cur) && 'the scenes', inc.shots && (cur.shots || []).length && 'the shot list', inc.kit && (cur.gear || []).length && 'the equipment list'].filter(Boolean);
      qrBox.replaceChildren(h('p', { class: 'small muted', style: 'text-align:center' }, `This link is too long for a QR code.${big.length ? ` Untick ${big.join(' or ')} to get one, or send the link.` : ' Send the link instead.'}`)); return;
    }
    import('./qr.js').then(m => m.qrSvg(url, { cellSize: 2 })).then(svg => { if (n === seq) { qrBox.innerHTML = svg; qrNote.hidden = false; } }).catch(() => { if (n === seq) { qrBox.replaceChildren(); qrNote.hidden = true; } });
  };
  const copy = async () => { if (!url) return; try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { area.select(); toast('Select the link and copy it'); } };
  mail.addEventListener('click', e => { if (!url || !mail.getAttribute('href')) { e.preventDefault(); return; } if (mail.dataset.long) { navigator.clipboard?.writeText(url).then(() => toast('The link is long, so it was copied: paste it into the email'), () => toast('Copy the link above and paste it into the email')); } });
  const share = async () => { if (!url) return; if (navigator.share) { try { await navigator.share({ title: `Shoot info: ${b.title}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } } copy(); };
  const acts = [h('button', { class: 'btn primary', onclick: copy }, icon('clipboard'), ' Copy link'), h('button', { class: 'btn ghost', onclick: share }, icon('share'), ' Share…')];
  // The palettes' tick is there only when a scheduled scene has a palette, and only beside a ticked Scenes: without the
  // scenes there is nothing for the palettes to go with, and none is sent.
  const cur = byId('bookings', b.id) || b, scheduled = hasScheduled(cur), coloured = scheduled && scenePalettes(cur).list.length > 0;
  let colours = null;
  const toggles = h('div', { class: 'crew-parts' }, PARTS.filter(([k]) => (k !== 'scenes' || scheduled) && (k !== 'colours' || coloured)).map(([k, label]) => {
    const row = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: inc[k], onchange: e => { inc[k] = e.target.checked; remember(inc); if (k === 'scenes' && colours) colours.hidden = !inc.scenes; make(); } }), h('span', null, label));
    if (k === 'colours') { colours = row; row.hidden = !inc.scenes; }
    return row;
  }));
  sheet(`Share with crew · ${b.title}`, h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'A read-only page for your cast and crew: the dates, call times, schedule and location, and whatever you tick below. Crew who use Vdex can add the shoot to their own Bookings from it; crew without it are offered to install Vdex first, or can just read the page in their browser.'),
    h('p', { class: 'small muted' }, 'Prices, rates, budgets, quotes, invoices, kit values and your booking notes are never included. Everything is inside the link itself, so there is no server and nothing is stored online. Anyone who has the link can read it, so send it to your cast and crew only. If plans change, send a new link: an old one keeps showing what it had.'),
    toggles,
    area,
    h('div', { class: 'actions' }, ...acts, mail, preview),
    qrBox, qrNote));
  make();
}
