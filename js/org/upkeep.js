// Vdex for Organisations: the maintenance and damage log of a team's equipment (B3, idea 15). Each item has a log of
// services, repairs and damage (the personal Vdex's service log, gear.log, with who wrote each entry, the booking it
// happened on and a photo), a condition ('ok', 'repair' or 'retired') that anyone who may write Equipment sets, and
// service reminders: every so many months (gear.js), on a date, every so many days, or every so many uses (bookings
// with the item that are over since its last service). Everything is in the item's own record, sealed with the
// Equipment key and signed like every write (§8.3). An entry's cost is money: it leaves the record for the item's money
// part (gmoney:, MONEY_SPLIT.gear) under the Money key, so a member without Money, a guest or a freelancer never holds
// it; it is written only once every device of the team reads that part (GEAR_READS). A photo goes the way a chat's
// does (Make smaller, then sealed in chunks): it is sent in a message, in the booking's chat when it was reported from
// a booking and in the team's general chat otherwise, and the entry keeps its thumbnail and where the message is.
// Loaded by the shell (window.logiHook 'gear-card', 'gear-log', 'gear-page', 'gear-line') only in a team.
import { h, sheet, toast, announce, fmtShort, todayISO, uid, money, parseISO, ymd } from '../util.js';
import * as U from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import { openForm } from '../form.js';
import { LOG_KINDS, lastService, serviceState } from '../pages/gear.js';
import { mayWriteKind, ROOM_GENERAL, roomOfBooking, LIMITS } from './proto.js';
import { verify } from './keys.js';
import { memberOf } from './log.js';

export const CONDITIONS = [['ok', 'In use'], ['repair', 'In repair'], ['retired', 'Retired']];
// What an entry of the log is: words alone, as a form's choices are (gear.js's may start with an emoji); its drawing beside it in the log.
export const KINDS = [...LOG_KINDS.filter(k => k[0] !== 'other').map(([k, words]) => [k, words.replace(/^[^\p{L}]+/u, '')]), ['damage', 'Damage'], ['other', 'Other']];
const KIND_ICO = { service: 'service', clean: 'clean', calibration: 'target', check: 'done', repair: 'repair', firmware: 'firmware', damage: 'warn' };
const kindLabel = k => (KINDS.find(x => x[0] === k) || KINDS[KINDS.length - 1])[1];
export const conditionOf = g => (g && (g.condition === 'repair' || g.condition === 'retired') ? g.condition : 'ok');
const holdDelete = (el, ...a) => (U.holdDelete ? U.holdDelete(el, ...a) : el); // (a page on an older build: tools/compat-any.mjs)
const THUMB = 8000;            // bytes of a photo's thumbnail kept in the entry (the record holds the last PHOTOS of them)
const PHOTOS = 30;
const days = (iso, n) => { const d = parseISO(iso); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(n))); };
const endOf = b => (b.endDate && b.endDate > b.date ? b.endDate : b.date);

// May this device write the team's Equipment (an admin or member with the page, while the team takes changes)?
export const mayWrite = T => !!T && T.can('gear') && T.can('edit') && mayWriteKind(T.me.role, 'gear');
// Are costs shown and asked for? With Money only, and only once every device of the team reads an item's money part.
export const mayCost = T => !!T && T.can('money') && T.gearReady === true;
const who = (T, mid) => { const m = mid && T && T.member ? T.member(mid) : null; return m ? m.name || (m.email ? m.email.split('@')[0] : '') || 'A teammate' : mid ? 'Someone who left' : ''; };
// Who wrote an entry, or set the condition, is signed by the writing device (SIGN.gear): those fields, the item and the
// team, with the device and the log entry the team stood at (`signed`: { dev, hn, sig }). Any member may write the whole
// record, so another device names the writer only when the signature checks with that device's key as the team's log
// gives it, and the device is that member's; otherwise "writer not confirmed". An entry changed after it was written
// (its writer, date, kind, note or booking) no longer checks: entries stay as written, or are removed.
const ENTRY = ['id', 'date', 'kind', 'note', 'by', 'bookingId'], COND = ['condition', 'conditionNote', 'conditionAt', 'conditionBy'];
const what = (T, gid, o, fields, dev, hn) => ({ t: T.tid, g: gid, ...Object.fromEntries(fields.filter(f => o[f] !== undefined).map(f => [f, o[f]])), dev, hn });
async function signOf(T, gid, o, fields) { const x = T._, dev = x.me.did, hn = x.head.n; return { dev, hn, sig: await x.me.sign('gear', what(T, gid, o, fields, dev, hn)) }; }
// The member a device was and its signing key, as the verified log has them now or, for a device since taken out of
// the team, at log entry n (the sync's stateAt). → { mid, sign } or null.
async function signerAt(T, did, n) {
  const x = T._;
  for (const st of [x.state, Number.isSafeInteger(n) && n !== x.head.n && x.sync ? await x.sync.stateAt(n) : null]) { const mid = st && memberOf(st, did); if (mid) return { mid, sign: st.members[mid].devices[did].sign }; }
  return null;
}
const checked = new Map();   // what was looked at → true (confirmed) or false
const checkKey = (T, gid, o, fields, mid, s) => JSON.stringify([T.tid, gid, fields.map(f => o[f]), mid, s || null]);
async function confirmed(T, gid, o, fields, mid, s) {
  if (!s || typeof s !== 'object' || typeof s.dev !== 'string' || typeof s.sig !== 'string' || !Number.isSafeInteger(s.hn)) return false;
  const by = await signerAt(T, s.dev, s.hn).catch(() => null);
  return !!by && by.mid === mid && (await verify(by.sign, 'gear', what(T, gid, o, fields, s.dev, s.hn), s.sig).catch(() => false));
}
// The writer's name once confirmed ('' while it is being checked: `redraw` is called when it is known).
function signedBy(T, gid, o, fields, mid, s, redraw) {
  if (!mid) return '';
  const k = checkKey(T, gid, o, fields, mid, s);
  if (checked.has(k)) return checked.get(k) ? who(T, mid) : 'writer not confirmed';
  if (checked.size > 2000) checked.clear();
  confirmed(T, gid, o, fields, mid, s).then(ok => { checked.set(k, ok); redraw(); });
  return '';
}

// How many times an item went out since its last service: bookings with it that are over, a cancelled one not counted.
// (Archived is the last stage of a finished job, so it counts, as in the utilisation report; clash.js leaves it out of
// overlaps, where it is right to.)
export function uses(g, bookings, today = todayISO()) {
  const since = lastService(g);
  return bookings.filter(b => b && b.status !== 'Cancelled' && Array.isArray(b.gear) && b.gear.includes(g.id) && typeof b.date === 'string' && endOf(b) < today && (!since || endOf(b) > since)).length;
}
// reminders(g, bookings) → [{ level: 'due' | 'soon' | 'repair' | 'retired', text }]: the item's condition and the team's
// reminders beyond the months gear.js counts (a date, every N days, every N uses).
export function reminders(g, bookings = [], today = todayISO()) {
  const out = [], c = conditionOf(g);
  if (c !== 'ok') out.push({ level: c, text: (c === 'repair' ? 'In repair' : 'Retired') + (g.conditionNote ? ': ' + String(g.conditionNote).split('\n')[0].slice(0, 120) : '') });
  if (c === 'retired') return out;
  const at = (due, why) => { if (!due) return; if (due <= today) out.push({ level: 'due', text: `Service due (${why}, ${fmtShort(due)})` }); else if (due <= days(today, 14)) out.push({ level: 'soon', text: `Service due ${fmtShort(due)} (${why})` }); };
  if (g.serviceDue) at(g.serviceDue, 'date set');
  const every = Math.floor(Number(g.serviceDays)) || 0, from = lastService(g) || g.purchased;
  if (every > 0 && from) at(days(from, every), `every ${every} days`);
  const n = Math.floor(Number(g.serviceUses)) || 0;
  if (n > 0) { const u = uses(g, bookings, today); if (u >= n) out.push({ level: 'due', text: `Service due: used ${u} time${u === 1 ? '' : 's'} since the last service (every ${n})` }); else if (u === n - 1) out.push({ level: 'soon', text: `Service due after the next use (every ${n})` }); }
  return out;
}
// Everything due for an item, the months of gear.js included: what the admins are reminded of. (A retired item is due
// for nothing: reminders() stops at it, and gear.js's serviceState says nothing of one.)
export const dueOf = (g, bookings, today) => [...serviceState(g).filter(s => s.level === 'due'), ...reminders(g, bookings, today).filter(s => s.level === 'due')];

/* ------------------------------------------------- writing ------------------------------------------------- */
const cur = id => store.byId('gear', id);
function put(g, patch) { const now = cur(g.id); if (!now) return false; return store.upsert('gear', { ...now, ...patch(now) }); }
// A log entry, by this device's member. The cost goes only where it may (space.js takes it out for the money part).
export async function addEntry(T, g, { date = todayISO(), kind = 'service', note = '', cost = '', bookingId = '', photo = null } = {}) {
  const e = { id: uid(), date, kind, note: String(note || ''), by: T.me.mid, ...(bookingId ? { bookingId } : {}), ...(photo ? { photo } : {}), ...(mayCost(T) && cost !== '' && cost != null ? { cost } : {}) };
  e.signed = await signOf(T, g.id, e, ENTRY);
  put(g, now => ({ log: [...(now.log || []), e] }));
  return e;
}
export async function setCondition(T, g, condition, note = '') {
  const c = CONDITIONS.some(x => x[0] === condition) ? condition : 'ok', set = { condition: c, conditionNote: c === 'ok' ? '' : String(note || ''), conditionAt: Date.now(), conditionBy: T.me.mid };
  set.conditionSigned = await signOf(T, g.id, set, COND);
  return put(g, () => set);
}
// The photo of an entry: made smaller at the team's level, sealed and sent in a message (the booking's chat, or the
// team's general one), then named in the entry with its thumbnail. → the entry's photo, or throws.
export async function sendPhoto(T, g, entryId, file, booking = null, note = '') {
  const [image, files, outbox, smaller] = await Promise.all([import('./image.js'), import('./files.js'), import('./outbox.js'), import('./smaller.js')]);
  const k = booking && T._.ridKey.get('booking:' + booking.id), room = k ? roomOfBooking(k) : ROOM_GENERAL;
  const p = await image.prepare(file, { level: T.smaller, budget: THUMB }), name = /\.(jpe?g|png|webp)$/i.test(file.name || '') ? file.name : 'damage.jpg';
  const hash = T.packs !== false ? await smaller.treeHash(p.blob) : '';
  const desc = await files.upload(T, { room, blob: p.blob, name, type: p.blob.type, hash });
  const sent = await outbox.message(T, { room, text: `🛠 Damage reported: ${g.name}${note ? '. ' + note : ''}`.slice(0, LIMITS.messageText), files: [{ ...desc, ...(p.thumb ? { thumb: p.thumb } : {}), ...(p.w && p.h ? { w: p.w, h: p.h } : {}) }] });
  const photo = { thumb: p.thumb || '', room, msg: sent.id };
  put(g, now => {
    let shown = 0;   // the newest PHOTOS thumbnails are kept in the record; older entries keep where the message is
    const log = (now.log || []).map(e => (e.id === entryId ? { ...e, photo } : e)).reverse().map(e => (e.photo && e.photo.thumb && ++shown > PHOTOS ? { ...e, photo: { ...e.photo, thumb: '' } } : e)).reverse();
    return { log };
  });
  return photo;
}
// Report damage: the item goes in for repair, with what happened, by whom, on which booking, and a photo if one is given.
export function reportDamage(T, g, booking = null) {
  if (!mayWrite(T)) { toast('You can’t change the team’s equipment.'); return; }
  const note = h('textarea', { id: 'org-damage-note', rows: 3, required: true, placeholder: 'What happened, and what is broken' });
  const pic = h('input', { id: 'org-damage-photo', type: 'file', accept: 'image/*' });
  const form = h('form', { class: 'form' },
    h('div', { class: 'field' }, h('label', { for: 'org-damage-note' }, 'What happened'), note),
    h('div', { class: 'field' }, h('label', { for: 'org-damage-photo' }, 'Photo (optional)'), pic, h('small', { class: 'muted' }, booking ? 'Sent, made smaller, in this booking’s chat.' : 'Sent, made smaller, in the team’s general chat.')),
    h('p', { class: 'small muted' }, `${g.name} is marked “In repair” until someone sets it back to In use.`),
    h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn ghost', onclick: () => s.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'Report damage')));
  const s = sheet('Report damage: ' + g.name, form, { dismissOnBackdrop: false });
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const text = note.value.trim(); if (!text) { note.setCustomValidity('Say what happened'); note.reportValidity(); return; }
    const file = pic.files && pic.files[0];
    s.close();
    const e = await addEntry(T, g, { kind: 'damage', note: text, bookingId: booking ? booking.id : '' });
    await setCondition(T, g, 'repair', text);
    const said = `${g.name}: damage reported, marked in repair.`; toast(said); announce(said);
    if (file) sendPhoto(T, g, e.id, file, booking, text).catch(err => toast('The damage is reported, but the photo could not be sent' + (err && err.code ? ' (' + err.code + ')' : '') + '.'));
  });
  setTimeout(() => note.focus(), 50);
}

/* ------------------------------------------------- screens ------------------------------------------------- */
const lineOf = st => h('div', { class: (st.level === 'due' || st.level === 'repair' ? 'warn' : 'note') + ' small org-upkeep-line' }, icon(st.level === 'due' ? 'warn' : st.level === 'soon' ? 'soon' : st.level === 'repair' ? 'repair' : 'blocked'), ' ' + st.text);
// What an item's card adds in a team: its condition and the team's reminders, and Report damage.
export function cardBits(T, g, el) {
  const db = store.db, rs = reminders(g, db.bookings || []);
  el.replaceChildren(...rs.map(lineOf), mayWrite(T) && conditionOf(g) !== 'retired' ? h('button', { class: 'btn ghost small org-damage-btn', type: 'button', onclick: () => reportDamage(T, cur(g.id) || g) }, icon('warn'), ' Report damage') : '');
}
// On a booking's gear list: Report damage, on that booking.
export function lineBits(T, g, b, el) {
  if (mayWrite(T)) el.replaceChildren(h('button', { class: 'linklike small org-damage-btn', type: 'button', 'aria-label': 'Report damage to ' + g.name, onclick: () => reportDamage(T, cur(g.id) || g, b) }, 'Report damage'));
}
// The Equipment page's notice: what is in repair and what is due by the team's reminders.
export function notice(T, el) {
  const db = store.db, rows = (db.gear || []).map(g => ({ g, rs: reminders(g, db.bookings || []).filter(r => r.level === 'due' || r.level === 'repair') })).filter(x => x.rs.length);
  const rep = rows.filter(x => conditionOf(x.g) === 'repair'), due = rows.filter(x => x.rs.some(r => r.level === 'due'));
  el.replaceChildren(rows.length ? h('div', { class: 'warn small org-upkeep-notice', role: 'note' },
    rep.length ? h('div', null, h('strong', null, icon('repair'), ' In repair: '), rep.map(x => x.g.name).join(' · ')) : null,
    due.length ? h('div', null, h('strong', null, icon('service'), ' Service due: '), due.map(x => x.g.name).join(' · ')) : null) : '');
}
// The item's log, as the team keeps it (in place of the personal Vdex's service log).
export function logSheet(T, g0) {
  const body = h('div', { class: 'stack org-upkeep' }); let close = () => {};
  const sym = (store.db.profile && store.db.profile.currency) || '$';
  const drop = e => put(g0, now => ({ log: (now.log || []).filter(x => x.id !== e.id) }));
  const draw = () => {
    const g = cur(g0.id); if (!g) return close();
    const w = mayWrite(T), entries = [...(g.log || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')), c = conditionOf(g);
    const all = [...serviceState(g), ...reminders(g, store.db.bookings || [])];
    body.replaceChildren(...[
      h('p', { class: 'small' }, h('strong', null, 'Condition: '), CONDITIONS.find(x => x[0] === c)[1], c !== 'ok' && g.conditionBy ? ` (set by ${signedBy(T, g.id, g, COND, g.conditionBy, g.conditionSigned, draw) || '…'}${g.conditionAt ? ', ' + new Date(g.conditionAt).toLocaleDateString() : ''})` : ''),
      ...all.map(lineOf),
      w ? h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => entryForm(T, g, draw) }, '+ Log an entry'),
        c !== 'retired' && h('button', { class: 'btn ghost', type: 'button', onclick: () => { close(); reportDamage(T, g); } }, icon('warn'), ' Report damage'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => conditionForm(T, g, draw) }, 'Condition…'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => remindForm(g, draw) }, 'Service reminders…')) : null,
      T.can('money') && !mayCost(T) ? h('p', { class: 'small muted' }, 'Costs can be kept here once every device in the team runs the latest Vdex.') : null,
      entries.length ? h('div', { class: 'list' }, entries.map(e => { const el = h('div', { class: 'card org-upkeep-entry' },
        h('div', { class: 'card-row' }, h('div', { class: 'grow' }, h('strong', null, icon(KIND_ICO[e.kind] || 'notes'), ' ' + kindLabel(e.kind)),
          h('div', { class: 'muted small' }, [e.date && fmtShort(e.date), e.by && signedBy(T, g.id, e, ENTRY, e.by, e.signed, draw), e.cost !== '' && e.cost != null && money(e.cost, sym), e.bookingId && (store.byId('bookings', e.bookingId) || {}).title].filter(Boolean).join(' · ')),
          e.note ? h('div', { class: 'small prewrap' }, e.note) : null),
        e.photo && e.photo.thumb ? h('img', { class: 'org-upkeep-thumb', src: /^data:image\/(jpeg|png|webp);base64,/.test(e.photo.thumb) ? e.photo.thumb : '', alt: 'Photo of the damage', style: 'max-width:96px;max-height:96px;border-radius:6px' }) : null,
          w ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Remove entry', onclick: () => { if (confirm('Remove this entry?')) { drop(e); draw(); } } }, icon('close')) : null),
        e.photo && e.photo.room && window.vdexTeam ? h('button', { class: 'linklike small', type: 'button', onclick: () => { close(); window.vdexTeam.openChat({ room: e.photo.room, title: g.name }); } }, 'The photo in the chat') : null);
      return w ? holdDelete(el, 'log entry', kindLabel(e.kind), () => { const r = drop(e); draw(); return r; }) : el; }))
        : h('p', { class: 'muted' }, 'Nothing logged yet. Services, repairs, damage, firmware updates and calibrations go here, with who did them.')].filter(Boolean));
  };
  ({ close } = sheet('Log: ' + g0.name, body));
  draw();
}
function entryForm(T, g, done) {
  openForm({ title: 'Log entry: ' + g.name, values: { date: todayISO(), kind: 'service', note: '', cost: '' },
    fields: [{ key: 'date', label: 'Date', type: 'date', required: true }, { key: 'kind', label: 'What', type: 'select', options: KINDS }, { key: 'note', label: 'Notes', type: 'textarea', rows: 2 },
      ...(mayCost(T) ? [{ key: 'cost', label: 'Cost', type: 'number', min: 0, step: 'any', hint: 'Seen only by those with Money.' }] : [])],
    onSave: async v => { await addEntry(T, g, v); toast('Logged'); done && done(); } });
}
function conditionForm(T, g, done) {
  openForm({ title: 'Condition: ' + g.name, values: { condition: conditionOf(g), note: g.conditionNote || '' }, fields: [{ key: 'condition', label: 'Condition', type: 'select', options: CONDITIONS }, { key: 'note', label: 'Why', type: 'textarea', rows: 2 }],
    onSave: async v => { await setCondition(T, g, v.condition, v.note); done && done(); } });
}
function remindForm(g, done) {
  openForm({ title: 'Service reminders: ' + g.name, values: { serviceEvery: g.serviceEvery || '', serviceDue: g.serviceDue || '', serviceDays: g.serviceDays || '', serviceUses: g.serviceUses || '' },
    fields: [{ key: 'serviceDue', label: 'Next service on', type: 'date' }, { key: 'serviceEvery', label: 'Every (months)', type: 'number', min: 0 }, { key: 'serviceDays', label: 'Every (days)', type: 'number', min: 0 }, { key: 'serviceUses', label: 'Every (uses)', type: 'number', min: 0, hint: 'A use is a booking with this item that is over.' }],
    onSave: v => { put(g, () => ({ serviceDue: v.serviceDue || '', serviceEvery: v.serviceEvery, serviceDays: v.serviceDays, serviceUses: v.serviceUses })); done && done(); } });
}
// The admins are told, at most every three days, what of the team's equipment is due for service or in repair.
export function nudge(T, { force = false } = {}) {
  if (!T || !T.can('admin') || !T.can('gear')) return null;
  const db = T.db || {}, gear = db.gear || [], due = gear.filter(g => dueOf(g, db.bookings || []).length), rep = gear.filter(g => conditionOf(g) === 'repair');
  if (!due.length && !rep.length) return null;
  const key = 'logi-upkeep-nudge:' + T.tid; let last = 0; try { last = Number(localStorage.getItem(key)) || 0; } catch { /* storage blocked */ }
  if (!force && Date.now() - last < 3 * 864e5) return null;
  try { localStorage.setItem(key, String(Date.now())); } catch { /* storage blocked */ }
  const words = [due.length && `${due.length} item${due.length === 1 ? ' is' : 's are'} due for service`, rep.length && `${rep.length} in repair`].filter(Boolean).join(', ') + '. Equipment page.';
  toast('Team equipment: ' + words);
  return words;
}
