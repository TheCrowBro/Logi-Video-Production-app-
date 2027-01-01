// Vdex for Organisations: the archive of a finished booking, and Download everything (docs/organisations-design.md
// §14, §22.5). Twelve months after its last day a booking leaves the lists and waits here: the admin saves it as a zip
// file (the booking, its chat, its files), and only when that copy is confirmed is the server asked to delete the
// booking's chat and files.
//
// An archive begins in archiveRun(), from a button's click; Download everything only from its button. The one other
// start is the team's own rule (idea 23, `archive.auto` in team:main, which only an admin's device writes): then the
// admin's device, once the team is open, archives what waits to that admin's Google Drive by itself, at most once a day,
// and only with a Google sign-in that is still good (no window ever opens without a tap; otherwise the card says to tap).
// Every other rule stands: the copy is confirmed by Google before the server deletes anything.
//
// What a zip is made from comes from the server, page by page, opened and verified by js/org/sync.js (never from what
// this device happens to keep of a chat), and before anything is deleted the copy is checked against the server's own
// list of the chat's files. The Drive upload lives here (js/providers.js is not changed and keeps nothing of it): it
// has a sign-in of its own, kept in memory for this visit only, so archiving never turns Google storage on in the
// person's own Vdex.
//
// The shell (js/org/shell.js) calls start() once the team is open and fills its slots with card(), everythingButton()
// and offers(); pages ask waiting() and bannerText().
import { h, sheet, toast, announce } from '../util.js';
import * as U from '../util.js';
import * as native from '../native.js';
import * as providers from '../providers.js';
import * as space from './space.js';
import * as sync from './sync.js';
import * as files from './files.js';
import { join as joinMoney } from './split.js';
import { blindOf } from './keys.js';
import { BILLING, KEEP, LIMITS, LIST_KIND, SINGLE_KIND, MONEY_SPLIT, ROOM_GENERAL, roomOfBooking, scopeOfKind, scopeOfRoom } from './proto.js';
import { BILLING_FIELDS } from './proto.js';   // (a client's billing details: with Money only, Contacts)
import { zipWriter, zipSize, planParts, safeName } from '../zip-write.js';
import { dayOfRoom } from './proto.js';   // (B5b: a booking's shoot days' rooms go with it)
import * as unit from './unit.js';
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const MB = 1000 * 1000, MiB = 1024 * 1024;
const PART = 500 * MB;                  // a zip made where no stream to disk exists is at most this large (§22.5)
const PART_APP = 100 * MB;              // …and in the phone app, where a file is handed over whole, this
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';   // Vdex sees only the files it made
const FOLDER = 'Vdex archive';
const G = 'https://www.googleapis.com';
let T = null;
const cards = new Set();                // the Archive cards on screen: each is redrawn when a run moves
let R = null;                           // the archive run in hand, or the last one: what the cards show
let E = null;                           // the Download everything in hand
let account = '';                       // the Google account chosen with "Use another account", for this visit
let gToken = null;                      // this file's own Google sign-in: { value, exp, account }; in memory only
const freed = new Map();                // room → what archiving it would free, as far as it has been worked out ({ n, more })
const roomIds = new Map();              // a due booking's id → its chat's room

/* ------------------------------------------------------ small things ------------------------------------------------------ */
let cssReady = null;
const css = () => cssReady || (cssReady = new Promise(res => {
  if (document.querySelector('link[data-org-css="chat"]')) return res();
  const l = h('link', { rel: 'stylesheet', href: new URL('./chat.css', import.meta.url).href, 'data-org-css': 'chat' });
  l.onload = l.onerror = () => res(); document.head.append(l);
}));
const sizeText = n => (n >= 1000 * MB ? (n / (1000 * MB)).toFixed(1) + ' GB' : n >= MB ? (n / MB).toFixed(n >= 10 * MB ? 0 : 1) + ' MB' : n >= 1000 ? Math.round(n / 1000) + ' KB' : n + ' bytes');
// (Element.append() writes a missing child as the word "null": put() leaves it out)
const put = (el, ...kids) => { el.append(...kids.filter(k => k != null && k !== false)); return el; };
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayText = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const whenText = at => { const d = new Date(at); return isNaN(d) ? '' : dayText(d); };
const iso = at => { const d = new Date(at); return isNaN(d) ? '' : d.toISOString(); };
const person = mid => { const m = T && T.member(mid); return m ? m.name || (m.email ? m.email.split('@')[0] : '') || 'A teammate' : 'Someone who left'; };
const slug = s => String(s || '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40) || 'team';
// A name for a file of its own (no folders in it), short enough for any disk. What the cut leaves at its end is
// cleaned as the zip writer cleans a name (no dot or space last), so chat.json names a file as the zip stores it.
const fileName = (s, max = 90) => { let n = safeName(String(s || '').replace(/[/\\]/g, '-')).replace(/\s+/g, ' ').trim(); while (new TextEncoder().encode(n).length > max) n = n.slice(0, -1); return n.replace(/[. ]+$/, '') || 'file'; };
// Names that are different from one another, whatever case a disk keeps them in ("name (2).ext").
const uniquer = () => { const used = new Set(); return name => { const dot = name.lastIndexOf('.'), cut = dot > name.lastIndexOf('/') + 1 ? dot : name.length; let n = name; for (let i = 2; used.has(n.toLowerCase()); i++) n = name.slice(0, cut) + ' (' + i + ')' + name.slice(cut); used.add(n.toLowerCase()); return n; }; };
const lastDay = b => [b.date, b.endDate, ...(Array.isArray(b.editDays) ? b.editDays.map(d => d && d.date) : [])].filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
const titleOf = b => (b && (b.title || b.client)) || 'Booking';
// The bookings that wait, the longest-finished first: the order the card lists them in and a run takes them in.
const dueOf = team => team.archiveDue().sort((a, b) => (lastDay(a) < lastDay(b) ? -1 : lastDay(a) > lastDay(b) ? 1 : titleOf(a).localeCompare(titleOf(b)) || (String(a.id) < String(b.id) ? -1 : 1)));
const bytesText = n => (Number(n) || 0).toLocaleString('en') + ' bytes';
class Stopped extends Error { constructor() { super('stopped'); this.name = 'Stopped'; } }
// What went wrong, in words for the person. `code`: what the run does about it.
class Trouble extends Error { constructor(words, code = '') { super(words); this.name = 'Trouble'; this.code = code; } }
// What stops one booking only: it is left waiting, nothing of it is deleted, and the run goes on with the others.
class Skip extends Trouble { constructor(words, code = '') { super(words, code); this.name = 'Skip'; } }
const wordsOf = e => {
  if (e instanceof Trouble) return e.message;
  const code = e && e.name === 'ApiError' ? e.code : '';
  if (['offline', 'timeout', 'server', 'not-ready', 'closed', 'busy'].includes(code)) return 'The connection to the team’s server was lost.';
  if (code === 'busy-day') return 'The team has made as many requests as it can today. Try again tomorrow.';
  if (code === 'forbidden') return 'Only the team’s admin can archive.';
  if (code === 'removed' || code === 'ended') return 'This device is no longer in the team.';
  if (e && e.name === 'AbortError') return 'It was closed before it finished.';
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'The browser did not let Vdex save there.';
  if (e && e.name === 'QuotaExceededError') return 'There is not enough room on this device.';
  console.warn('org:', e);
  return code ? 'The server did not take it (' + code + ').' : 'Something went wrong: ' + ((e && e.message) || e) + '.';
};
const roomOfId = async (team, id) => {
  const x = team._ || {}, k = x.ridKey && x.ridKey.get('booking:' + id);
  if (k) return roomOfBooking(k);
  return x.ring && x.ring.bookings ? roomOfBooking(await blindOf(x.ring.bookings.blind, 'booking:' + id)) : '';
};

/* ------------------------------------------- what a zip is made from ------------------------------------------- */
// Everything this member holds on the server, read page by page, opened and verified (sync.exportPages). `rooms`: only
// the messages of these rooms are kept (an archive needs its bookings' chats, not the whole team's); `recs`: keep the
// records too. → { recs: Map(rid → body), msgs: Map(room → [message, oldest first]), files: the server's own list of
// every finished file ([{ fid, room, size, n }]), refused: how many things did not verify and were left out }.
async function readServer(team, { rooms = null, recs = true, signal, onProgress } = {}) {
  const out = { recs: new Map(), msgs: new Map(), files: [], rooms: [], refused: 0, n: 0 };
  await sync.exportPages(team, page => {
    if (signal && signal.aborted) throw new Stopped();
    if (recs) for (const r of page.recs) { if (r.body === null) out.recs.delete(r.rid); else out.recs.set(r.rid, r.body); }
    for (const m of page.msgs) { if (rooms && !rooms.has(m.room)) continue; if (!out.msgs.has(m.room)) out.msgs.set(m.room, []); out.msgs.get(m.room).push(m); }
    if (page.files.length) out.files = page.files;
    if (page.rooms.length) out.rooms = page.rooms;
    out.refused += page.refused; out.n += page.recs.length + page.msgs.length;
    if (onProgress) onProgress(out.n);
  });
  for (const list of out.msgs.values()) list.sort((a, b) => a.seq - b.seq);
  return out;
}
// A chat as a file: every message in order (who, when, the words, its files by the names they have in the zip), and
// the files themselves. `name`: gives each file a name of its own. → { json, files: [{ name, size, file }] }
function chatOf(msgs, name, title, leftOut = null) {
  const list = [], out = [];
  let n = 0;
  for (const m of msgs) {
    const row = { n: m.seq, at: iso(m.at), from: person(m.mid) };
    if (m.gone) row.deleted = true;
    else {
      row.text = m.text || '';
      if (m.edited) row.edited = { by: person(m.edited.by || m.mid), at: iso(m.edited.at) };
      if (m.files && m.files.length) row.files = m.files.map(f => { const entry = name((++n) + '-' + fileName(f.name || 'file')); out.push({ name: entry, size: Number(f.z ? f.raw : f.size) || 0, file: f, streamed: true, from: row.from, at: m.at, chat: title }); return entry; });
    }
    list.push(row);
  }
  return { json: JSON.stringify({ chat: title, messages: list, ...(leftOut ? { leftOut } : {}) }, null, 2), files: out };
}
// What a copy made without them leaves out (rulings-7, 8): the numbers of the messages this device could not read and
// check, and the files the server holds that no message here names (by id and size: only a message carries a name).
// A shoot day's chat that is not whole is named with what it leaves out (`days`: [{ room, title, messages, files }], B5b).
const filesOut = list => list.map(f => ({ id: f.fid, size: Number(f.size) || 0 }));
const leftOutOf = plan => { const days = (plan.dayGaps || []).map(g => ({ room: g.room, title: g.title, messages: g.holeSeqs, files: filesOut(g.missing) })); return { messages: plan.holeSeqs, files: filesOut(plan.missing), ...(days.length ? { days } : {}) }; };
// Is all that a copy would leave out among what the admin was asked about (`agreed`, a leftOut)?
const within = (l, agreed) => { if (!agreed) return false; const seqs = new Set(agreed.messages || []), ids = new Set((agreed.files || []).map(f => f.id)); return l.messages.every(n => seqs.has(n)) && l.files.every(f => ids.has(f.id)) && (l.days || []).every(d => within({ messages: d.messages, files: d.files }, (agreed.days || []).find(a => a && a.room === d.room))); };
const leftOutWords = l => [l.messages.length ? `${plural(l.messages.length, 'message', 'messages')} this device could not read and check (number${l.messages.length > 1 ? 's' : ''} ${l.messages.join(', ')} of the chat)` : '',
  l.files.length ? `${plural(l.files.length, 'file', 'files')} that no message names (${l.files.map(f => 'file ' + f.id + ', ' + sizeText(f.size)).join('; ')})` : '',
  ...(l.days || []).map(d => `in the chat of “${d.title}”, ${leftOutWords({ messages: d.messages, files: d.files })}`)].filter(Boolean).join(' and ');
// A booking skipped because the copy would not be whole: when that was first and last seen, on this device, in the
// team's cache. After two runs at least a day apart the card offers to archive it without what is missing.
const skipsOf = team => { const x = team._ || {}; return { ...((x.settings && x.settings.archSkips) || {}) }; };
async function keepSkips(team, skips) { const x = team._; if (!x || !x.db) return; x.settings = { ...(x.settings || {}), archSkips: skips }; await x.db.put('meta', 'settings', x.settings).catch(() => {}); }
async function noteSkip(team, id, leftOut) {
  const skips = skipsOf(team), was = skips[id], now = Date.now();
  skips[id] = { first: was ? was.first : now, last: now, leftOut };
  await keepSkips(team, skips);
  return now - skips[id].first >= DAY_MS;
}
async function dropSkip(team, id) { const skips = skipsOf(team); if (!skips[id]) return; delete skips[id]; await keepSkips(team, skips); }
const DAY_MS = 864e5;
// Every file the server holds for a room must be in the copy: a file no message here names would be deleted unseen.
const missingFiles = (server, room, entries) => { const have = new Set(entries.map(e => e.file.fid)); return server.filter(f => f.room === room && !have.has(f.fid)); };
const utf8 = s => new TextEncoder().encode(s);
// The cost of the texts every part carries is known before a part is planned.
const textEntry = (name, text) => { const bytes = utf8(text); return { name, size: bytes.length, bytes, streamed: false }; };
// A file of a chat that does not open on this device: a chunk that does not open under the key its message names (a
// teammate's device can write such a message, and nothing but opening a chunk shows it), a damaged chunk, or one the
// server no longer has. It stops only itself.
const unopened = e => !!e && (e.name === 'EnvelopeError' || (e.name === 'ApiError' && e.code === 'not-found'));
const UNOPENED = 'Files that did not open.txt';
const unopenedText = bad => ['These files of the chats could not be opened on this device, so this copy does not hold them (or not',
  'all of them). Their messages are in the chats all the same.', '',
  ...bad.map(e => `${e.chat}: ${e.from}’s file “${e.file.name || 'file'}” of ${whenText(e.at)}` + (e.got ? ` is only partly in this copy (${bytesText(e.got)} of ${bytesText(e.size)}).` : ' is not in this copy.')), ''].join('\r\n');
// One zip, written to `write`: texts as they are, files streamed from the server and opened chunk by chunk. A file
// that does not open is left out (or, should it stop half way, ends there: the size and check that follow a streamed
// file's bytes say what it holds, so the zip stays whole) and is listed in what comes back. `tail(bad)`: a text to end
// the zip with, or null. → { size, entries, bad: [entry with `got`, the bytes that went in] }
async function writeZip(team, entries, write, { signal, onBytes, tail = null } = {}) {
  const zip = zipWriter(async bytes => { if (signal && signal.aborted) throw new Stopped(); await write(bytes); if (onBytes) onBytes(bytes.length); });
  const bad = [];
  for (const e of entries) {
    if (signal && signal.aborted) throw new Stopped();
    if (e.bytes) { await zip.add(e.name, e.bytes); continue; }
    const r = files.stream(team, e.file).getReader();
    let first;
    try { first = await r.read(); } catch (err) { if (!unopened(err)) throw err; bad.push({ ...e, got: 0 }); continue; }   // (nothing of it is written yet)
    let got = 0, broke = false;
    const bytes = (async function* () {
      try { for (let p = first; !p.done; p = await r.read()) { got += p.value.length; yield p.value; } } catch (err) { if (!unopened(err)) throw err; broke = true; } finally { try { r.releaseLock(); } catch { /* let go */ } }
    })();
    await zip.add(e.name, bytes, { size: e.size });
    if (broke || got !== e.size) bad.push({ ...e, got });
  }
  const last = tail ? tail(bad) : null;
  if (last) await zip.add(last.name, last.bytes);
  return { ...(await zip.close()), bad };
}
// What the card says of a booking whose chat holds a file that did not open. `kept`: what was made of it all the same.
const badWords = (b, bad, kept = '') => { const e = bad[0]; return `${bad.length > 1 ? plural(bad.length, 'file', 'files') + ' of its chat did not open. One: ' : ''}“${e.file.name || 'file'}”, sent by ${e.from} on ${whenText(e.at)} in the chat of “${titleOf(b)}”, could not be opened on this device, so a copy would not be whole. ${kept}Nothing was deleted. You can delete that message in the booking’s chat (Open its chat) and tap again.`; };
const zipBytes = entries => zipSize(entries);

/* ------------------------------------------------ where a zip goes ------------------------------------------------ */
// A file in a folder the person picked (or one they named): written as it is made, and read back to see it is whole.
async function toHandle(fileHandle) {
  const w = await fileHandle.createWritable(); let n = 0;
  return { write: async bytes => { await w.write(bytes); n += bytes.length; }, close: async () => { await w.close(); const f = await fileHandle.getFile(); if (f.size !== n) throw new Trouble('The file on this device is not the size that was written. Nothing was deleted.', 'size'); return n; }, abort: () => w.abort().catch(() => {}) };
}
// Where no stream to disk exists: the zip is gathered (the browser keeps large gatherings on disk) and handed over whole.
function toBlob() {
  let blob = new Blob([]), parts = [], held = 0, n = 0;
  const fold = () => { if (parts.length) { blob = new Blob([blob, ...parts]); parts = []; held = 0; } };
  return { write(bytes) { parts.push(bytes); held += bytes.length; n += bytes.length; if (held >= 32 * MiB) fold(); }, close() { fold(); return new Blob([blob], { type: 'application/zip' }); }, get size() { return n; } };
}
// Handed to the browser's downloads, or to the phone's save sheet. → false when the phone's sheet was closed unsaved.
async function saveBlob(blob, name) {
  if (native.isApp) return native.files.save(name, blob, 'application/zip');
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120e3);
  return true;
}
const canPickFolder = () => !native.isApp && typeof window.showDirectoryPicker === 'function';
const canPickFile = () => !native.isApp && typeof window.showSaveFilePicker === 'function';
const partSize = o => Number(o.partBytes) || (native.isApp ? PART_APP : PART);

/* ----------------------------------------------------- Google Drive ----------------------------------------------------- */
// The account the person's own Vdex last signed in to Google with, if any: named on the card before anything is sent.
const hinted = () => { try { return localStorage.getItem('logi-google-email') || ''; } catch { return ''; } };
const namedAccount = () => account || hinted();
const GOOGLE_WORDS = { access_denied: 'Google sign-in was cancelled.', popup_closed: 'The Google window was closed before signing in.', popup_failed_to_open: 'The browser blocked the Google window. Allow pop-ups for Vdex and tap again.' };
// A sign-in for the archive: from the tap, asking only for the files Vdex itself makes. A sign-in of the person's own
// Vdex that is still good for those files is used as it is; otherwise Google's window opens. `choose`: Google asks
// which account, whatever was used before.
async function googleSignIn(choose) {
  if (!choose && gToken && gToken.exp > Date.now() && (!account || gToken.account === account)) return gToken.value;
  if (!choose && !account) { try { return await providers.googleToken(DRIVE_FILE, false); } catch { /* none that will do: ask */ } }
  const id = providers.settings.gdriveId();
  if (!id) throw new Trouble('Google sign-in isn’t ready in this copy of Vdex. Use Save to this device.', 'no-google');
  const hint = choose ? '' : namedAccount();
  const take = r => { if (r && !r.error && r.access_token && r.scope && !String(r.scope).split(' ').includes(DRIVE_FILE)) throw new Trouble('Google didn’t give Vdex the permission it needs. Tap again and leave the box ticked.', 'sign-in'); if (!r || r.error || !r.access_token) throw new Trouble(GOOGLE_WORDS[r && r.error] || 'Google did not sign you in' + (r && r.error ? ' (' + r.error + ')' : '') + '.', 'sign-in'); gToken = { value: r.access_token, exp: Date.now() + Number(r.expires_in || 3600) * 1000 - 60000, account: '' }; return gToken.value; };
  if (window.vdexDesktop && window.vdexDesktop.googleSignIn) {       // the desktop app: Google's page opens in the web browser
    toast('Carry on in your web browser: sign in to Google there, then come back to Vdex.');
    return take(await window.vdexDesktop.googleSignIn({ client: id, scope: DRIVE_FILE, hint }));
  }
  if (native.auth.available()) {                                      // the iPhone app: the phone's sign-in window
    const q = new URLSearchParams({ client: id, scope: DRIVE_FILE });
    const back = await native.auth.start(`${location.origin}${location.pathname.replace(/[^/]*$/, '')}signin-google.html?${q}${hint ? '#hint=' + encodeURIComponent(hint) : ''}`);
    if (!back) throw new Trouble('The sign-in was closed before it finished.', 'sign-in');
    return take(Object.fromEntries(new URL(back).searchParams));
  }
  await providers.loadGIS();
  return new Promise((res, rej) => {
    const done = r => { try { res(take(r)); } catch (e) { rej(e); } };
    const client = window.google.accounts.oauth2.initTokenClient({ client_id: id, scope: DRIVE_FILE, callback: done, error_callback: e => rej(new Trouble(GOOGLE_WORDS[e && e.type] || 'Google sign-in did not finish.', 'sign-in')) });
    client.requestAccessToken(choose ? { prompt: 'select_account' } : hint ? { prompt: '', login_hint: hint } : { prompt: '' });
  });
}
// A sign-in that needs no window (idea 23's automatic run): this visit's own, or the person's own Vdex's that is still
// good for the files Vdex makes (renewed without a window where Vdex's server can). Else a Trouble: a tap is needed.
// This visit's token when it is still good and of the account chosen this visit (as googleSignIn), '' when an account
// was chosen and the token is not good for it (Vdex's own Google sign-in may be another Drive), null: ask Vdex's own.
export function silentPick(tok, acct, t = Date.now()) { if (tok && tok.exp > t && (!acct || tok.account === acct)) return tok.value; return acct ? '' : null; }
async function silentToken() {
  const v = silentPick(gToken, account); if (v) return v;
  const again = () => new Trouble('Google Drive needs you to sign in again: tap Archive now.', 'sign-in');
  if (v === '') throw again();
  try { return await providers.googleToken(DRIVE_FILE, false); } catch { throw again(); }
}
async function gfetch(token, url, opts = {}) {
  let r;
  try { r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } }); } catch (e) { if (opts.signal && opts.signal.aborted) throw new Stopped(); throw new Trouble('Google Drive could not be reached. Nothing was deleted.', 'net'); }
  if (r.status === 401) { gToken = null; throw new Trouble('Google asks you to sign in again. Tap Archive now to carry on: bookings already archived are done.', 'sign-in'); }
  if (r.status === 403 || r.status === 507) { let why = ''; try { why = JSON.stringify(await r.clone().json()); } catch { /* no words */ } throw new Trouble(/storageQuota|quota/i.test(why) ? 'That Google Drive is full. Nothing was deleted.' : 'Google Drive refused the upload. Nothing was deleted.', 'drive'); }
  return r;
}
// The Drive the archive goes to: signed in to, its account read (and named before a byte is sent), its folder found
// or made. → { token, account, folder }
async function openDrive(choose, signal, silent = false) {
  const token = silent ? await silentToken() : await googleSignIn(choose);
  const about = await gfetch(token, G + '/drive/v3/about?fields=user(displayName,emailAddress)', { signal });
  if (!about.ok) throw new Trouble('Google Drive did not say whose it is. Nothing was sent.', 'drive');
  const who = ((await about.json()).user || {}).emailAddress || '';
  if (!who) throw new Trouble('Google Drive did not say whose it is. Nothing was sent.', 'drive');
  if (gToken && gToken.value === token) gToken.account = who;
  if (choose) account = who;
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await gfetch(token, `${G}/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`, { signal });
  let folder = found.ok ? (((await found.json()).files || [])[0] || {}).id : '';
  if (!folder) {
    const made = await gfetch(token, G + '/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }), signal });
    if (!made.ok) throw new Trouble('The folder “' + FOLDER + '” could not be made in Google Drive. Nothing was sent.', 'drive');
    folder = (await made.json()).id;
  }
  return { token, account: who, folder };
}
// One file, sent with Google's resumable upload in pieces of 8 MiB: the zip is never whole in memory. After a piece
// that did not arrive Google is asked how far it got, and the rest is sent again. → { write, close() → { id, name,
// size: what Google says it holds, written } }.
async function toDrive(drive, name, signal) {
  const begin = await gfetch(drive.token, G + '/upload/drive/v3/files?uploadType=resumable&fields=id,name,size', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/zip' }, body: JSON.stringify({ name, parents: [drive.folder], mimeType: 'application/zip' }), signal });
  const session = begin.ok ? begin.headers.get('Location') : '';
  if (!session) throw new Trouble('Google Drive did not take the upload. Nothing was deleted.', 'drive');
  const piece = new Uint8Array(LIMITS.drivePiece); let fill = 0, has = 0, written = 0, answer = null;
  const sleep = ms => new Promise((res, rej) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(new Stopped()); }, { once: true }); });
  // How far Google has got: the number of bytes it holds, or the finished file.
  const taken = async (r, sentTo) => {
    if (r.status === 200 || r.status === 201) { answer = await r.json(); return sentTo || 0; }
    if (r.status === 308) { const range = r.headers.get('Range'), m = /bytes=0-(\d+)/.exec(range || ''); return m ? Number(m[1]) + 1 : range === null && sentTo !== null ? sentTo : 0; }
    if (r.status === 404 || r.status === 410) throw new Trouble('Google Drive let go of the upload. Tap Archive now to start this booking again: nothing was deleted.', 'drive');
    return -1;                                                        // a failure of Google's: ask where it stands, and go on
  };
  const send = async (bytes, last) => {
    const base = has, end = base + bytes.length; let tries = 0;
    for (let turn = 0; turn < 60; turn++) {
      if (signal && signal.aborted) throw new Stopped();
      const rest = bytes.subarray(has - base);
      let r = null;
      try { r = await fetch(session, { method: 'PUT', headers: { 'Content-Range': rest.length ? `bytes ${has}-${end - 1}/${last ? end : '*'}` : `bytes */${last ? end : '*'}` }, body: rest.length ? rest : undefined, signal }); } catch (e) { if (signal && signal.aborted) throw new Stopped(); }
      if (r && [400, 401, 403].includes(r.status)) throw new Trouble('Google Drive refused the upload (the Drive may be full). Nothing was deleted.', 'drive');
      let now = r ? await taken(r, end) : -1;
      if (now < 0) {                                                  // not known: wait, ask how far it got, send what is missing
        if (++tries > 6) break;
        await sleep(Math.min(30e3, 500 * 2 ** tries));
        try { const q = await fetch(session, { method: 'PUT', headers: { 'Content-Range': 'bytes */*' }, signal }); now = await taken(q, null); } catch (e) { if (signal && signal.aborted) throw new Stopped(); now = -1; }
        if (answer) return;
        if (now < 0) continue;
      }
      has = Math.max(base, Math.min(now, end));
      if (answer || (has >= end && !last)) return;
    }
    throw new Trouble('The upload to Google Drive stopped and could not be taken up again. Nothing was deleted.', 'net');
  };
  return {
    async write(bytes) { written += bytes.length; for (let at = 0; at < bytes.length;) { const n = Math.min(bytes.length - at, piece.length - fill); piece.set(bytes.subarray(at, at + n), fill); fill += n; at += n; if (fill === piece.length) { await send(piece, false); fill = 0; } } },
    async close() { await send(piece.subarray(0, fill), true); return { id: answer && answer.id, name: (answer && answer.name) || name, size: answer ? Number(answer.size) : NaN, written }; },
  };
}

/* ------------------------------------------------------ the archive ------------------------------------------------------ */
const ARCHIVE_README = (team, b, when, n, of, leftOut = null) => [
  'Vdex: the archive of one booking',
  '',
  `Booking: ${titleOf(b)}${b.date ? ' (' + b.date + (b.endDate && b.endDate > b.date ? ' to ' + b.endDate : '') + ')' : ''}`,
  `Team: ${team.name || 'Your team'}`,
  `Archived: ${when}, by ${person(team.me.mid)}`,
  ...(of > 1 ? [`This is part ${n} of ${of}. Each part opens by itself; together they hold every file of the chat.`] : []),
  '',
  'booking.json   The booking as Vdex held it, with its quote, invoice and budget where there were any.',
  'chat.json      Every message of the booking’s chat, in order: who wrote it, when, the words, and the names of its files.',
  ...(b.endDate > b.date || (Array.isArray(b.unitDays) && b.unitDays.length) ? ['days/          Each shoot day’s chat, as chat.json is the booking’s, where a day had one; its files are under files/days/.'] : []),
  'files/         The photos and files sent in the chat, under the names chat.json gives them.',
  ...(leftOut ? ['', `Left out, as you chose (“Archive without them”): ${leftOutWords(leftOut)}. They are not in this copy and were`,
    'deleted from the team’s server with the chat. ' + (leftOut.days ? 'chat.json and each day’s file under days/ list them under "leftOut".' : 'chat.json lists them under "leftOut".')] : []),
  '',
  'This is an ordinary zip file: any unzip tool opens it. Twelve months after its last day the booking left Vdex’s',
  'lists. When this copy is confirmed (on Google Drive by its size, on a device by your “Yes”), Vdex deletes the',
  'booking’s chat and files from the team’s server; the Team page’s Archived bookings list says when. Vdex does not',
  'read this file back in, so keep it where you keep finished work.',
  '',
].join('\r\n');
// What one booking's zip holds: its texts, and the chat's files, with the names they will have. → { name, texts,
// files, missing }.
function planBooking(team, b, room, server, pickName, without = false) {
  const msgs = server.msgs.get(room) || [], inZip = uniquer();
  const name = pickName(fileName('Vdex archive ' + (lastDay(b) || 'undated') + ' ' + titleOf(b), 80));
  // The server numbers a chat's messages 1, 2, 3… and keeps a deleted one's place, so a number with no message here
  // is a message this device could not verify (or one that came while the pages were read): the copy is not whole.
  const top = Math.max((server.rooms.find(r => r.room === room) || { seq: 0 }).seq, msgs.reduce((n, m) => Math.max(n, m.seq), 0));
  const have = new Set(msgs.map(m => m.seq)), holeSeqs = []; for (let n = 1; n <= top; n++) if (!have.has(n)) holeSeqs.push(n);
  const named = chatOf(msgs, () => '', ''), missing = room ? missingFiles(server.files, room, named.files) : [];
  const plan = { name, room, msgs, top, holes: holeSeqs.length, holeSeqs, missing, v: server.v ? server.v.get(room) || 0 : 0 };
  plan.leftOut = without && (plan.holes || missing.length) ? leftOutOf(plan) : null;
  const chat = chatOf(msgs, n => inZip('files/' + n), titleOf(b), plan.leftOut);
  return { ...plan, texts: [['booking.json', JSON.stringify(b, null, 2)], ['chat.json', chat.json]], files: chat.files };
}
// A booking's shoot days' chats (B5b, idea 12; §15.19) go into its copy with it, for the server deletes them with the
// booking's: days/<Day 2 date>.json and their files under files/days/. A day's chat that is not whole (a message this
// device could not read and check, one the team's keeping rule deleted, a file no message names) stops the booking as
// its own chat would, and is named, as the booking's is, by the question that offers to archive without what is missing
// (plan.dayGaps, leftOutOf `days`).
const withDays = set => ({ has: room => set.has(room) || (!!dayOfRoom(room) && set.has(dayOfRoom(room).booking)) });
const dayTitle = (room, bookings) => { const d = dayOfRoom(room); if (!d) return ''; const b = bookings.get(d.booking), day = b ? unit.days(b).find(x => x.id === d.day) : null; return (b ? ((lastDay(b) || '') + ' ' + titleOf(b)).trim() : 'A booking that was deleted (' + d.booking.slice(2, 8) + ')') + ' – ' + (day ? unit.label(day) : 'a shoot day (' + d.day + ')'); };
function daysInto(plan, b, server, without = false) {
  const list = unit.days(b), inZip = uniquer(), at = plan.room + '.';
  plan.dayGaps = [];
  const rooms = [...new Set([...server.msgs.keys(), ...server.rooms.map(r => r.room)])].filter(r => typeof r === 'string' && r.startsWith(at) && dayOfRoom(r)).sort();
  for (const room of rooms) {
    const msgs = server.msgs.get(room) || [], id = dayOfRoom(room).day, day = list.find(d => d.id === id);
    const top = Math.max((server.rooms.find(r => r.room === room) || { seq: 0 }).seq, msgs.reduce((n, m) => Math.max(n, m.seq), 0));
    const have = new Set(msgs.map(m => m.seq)), holeSeqs = []; for (let n = 1; n <= top; n++) if (!have.has(n)) holeSeqs.push(n);
    const name = fileName(day ? (day.gone ? 'A deleted day ' : 'Day ' + day.n + ' ') + (day.date || '') : 'Shoot day ' + id, 60).trim(), title = titleOf(b) + ' – ' + (day ? unit.label(day) : 'a shoot day');
    const named = chatOf(msgs, () => '', ''), missing = missingFiles(server.files, room, named.files);
    // (not whole: named, so the question that offers to archive without what is missing names it too, rulings-7, 8)
    const gap = holeSeqs.length || missing.length ? { room, title, holes: holeSeqs.length, holeSeqs, missing } : null;
    if (gap) plan.dayGaps.push(gap);
    const chat = chatOf(msgs, n => inZip('files/days/' + name + '/' + n), title, without && gap ? { messages: holeSeqs, files: filesOut(missing) } : null);
    plan.texts.push([inZip('days/' + name + '.json'), chat.json]); plan.files.push(...chat.files);
  }
  plan.dayRooms = rooms.length;
  return plan;
}
// A chat as the server holds it now, every message's number, id and version, read page by page from the newest.
async function serverRoom(team, room) {
  const out = []; let before = 0;
  for (let i = 0; i < 100000; i++) {
    let a; try { a = await team._.req('room', { params: { room }, query: { ...(before ? { before } : {}), limit: LIMITS.roomPage }, quiet: true }); } catch (e) { if (e && e.name === 'ApiError' && e.code === 'not-found') return out; throw e; }
    const list = (Array.isArray(a.msgs) ? a.msgs : []).filter(m => m && Number.isSafeInteger(m.seq) && m.seq > 0 && (!before || m.seq < before));
    if (!list.length) return out;
    for (const m of list) out.push({ seq: m.seq, id: m.id, ver: Number(m.ver) || 0 });
    before = Math.min(...list.map(m => m.seq));
    if (before <= 1) return out;
  }
  return out;
}
const tell = () => { for (const draw of [...cards]) { try { draw(); } catch (e) { console.warn('org:', e); } } };
// archiveRun(how, opts): every booking that waits, one after another. Called from a button's click, and only from
// there (the sign-in window and the folder picker need the tap, and so does the rule that nothing is archived by
// itself). how: 'drive' | 'device'. opts: { choose (Google asks which account), partBytes (tests: the size of a part) }.
async function archiveRun(how, opts = {}) {
  const team = T;
  if (!team || !team.can('admin') || (R && R.on)) return;
  const due = dueOf(team);
  if (!due.length) return;
  const ctl = new AbortController(), signal = ctl.signal;
  const run = R = { on: true, auto: !!opts.auto, how, n: due.length, i: 0, title: '', step: how === 'drive' ? 'Signing in to Google…' : 'Getting ready…', got: 0, of: 0, done: [], saved: [], skipped: [], freed: 0, account: '', error: '', ask: null, parts: 0, stop: () => ctl.abort() };
  const skip = (b, e) => { run.skipped.push({ id: b.id, title: titleOf(b), words: e.message, without: e.without || null }); tell(); };
  const step = (text, got = 0, of = 0) => { run.step = text; run.got = got; run.of = of; tell(); };
  tell();
  const confirmOne = async (b, plan, size, where) => {
    // A message that came, or was edited (an edit keeps its number), while the zip was being made is not in it as it
    // is now: nothing is deleted, and the next tap takes it. The server is asked for the whole chat now (this device
    // may not have heard of the change yet), and every message must be the one copied, at the version copied.
    let now;
    try { now = await serverRoom(team, plan.room); }
    catch (e) { throw new Trouble('The team’s server could not be asked whether the chat of “' + titleOf(b) + '” is still as it was copied. Nothing was deleted.', 'net'); }
    if (now.some(m => m.seq > plan.top)) throw new Skip('A new message arrived in the chat of “' + titleOf(b) + '” while it was being archived. Tap again to archive it with that message.', 'moved');
    // A message the admin chose to leave out (one this device could not read and check) is still on the server, and is
    // not in the copy: that is the one left out, not a change. (A change to it moves the room's counter, below.)
    const copied = new Map(plan.msgs.map(m => [m.seq, m])), left = new Set(plan.leftOut ? plan.leftOut.messages : []);
    if (now.some(m => { const c = copied.get(m.seq); return c ? c.id !== m.id || c.ver !== m.ver : !left.has(m.seq); })) throw new Skip('A message in the chat of “' + titleOf(b) + '” was changed while it was being archived, so this copy is not the chat as it is now. Nothing was deleted. Tap again to archive it as it is now.', 'moved');
    // The server takes it only at the room's change counter the copy was made at (rulings-7, 9).
    let r;
    try { r = await team.admin.archive(b.id, { how, size, where, v: plan.v, days: plan.dayRooms || 0 }); }   // (days: its shoot days' rooms in the copy, B5b)
    catch (e) { if (e && e.name === 'ApiError' && e.code === 'conflict' && e.body && e.body.why === 'moved') throw new Skip('The chat of “' + titleOf(b) + '” changed on the team’s server while it was being archived (a message, or a file), so this copy is not the chat as it is now. Nothing was deleted. Tap again to archive it as it is now.', 'moved'); throw e; }
    run.freed += Number(r && r.freed) || 0; freed.delete(plan.room); roomIds.delete(b.id); await dropSkip(team, b.id);
    run.done.push({ id: b.id, title: titleOf(b), name: plan.name, size });
  };
  try {
    // The tap's own work first: the sign-in window, or the folder to save in, opens from the tap.
    let drive = null, folder = null;
    if (how === 'drive') { drive = await openDrive(!!opts.choose, signal, !!opts.auto); run.account = drive.account; }
    else if (canPickFolder()) { try { folder = await window.showDirectoryPicker({ id: 'vdex-archive', mode: 'readwrite' }); } catch (e) { if (e && e.name === 'AbortError') throw new Stopped(); throw e; } }
    step('Reading the chats of ' + plural(due.length, 'booking', 'bookings') + ' from the team’s server…');
    const rooms = new Map(); for (const b of due) { const room = await roomOfId(team, b.id); if (!room) throw new Trouble('This device does not hold the key to the chat of “' + titleOf(b) + '”. Nothing was deleted.', 'key'); rooms.set(b.id, room); }
    // Each room's change counter before its messages are read: a change after it, even while they are read, makes the
    // server refuse the confirmation, and nothing is deleted (rulings-7, 9).
    const vs = new Map();
    for (const room of new Set(rooms.values())) { let v = 0; try { v = Number((await team._.req('room', { params: { room }, query: { limit: 1 }, quiet: true })).v) || 0; } catch (e) { if (!(e && e.name === 'ApiError' && e.code === 'not-found')) throw e; } vs.set(room, v); }
    const server = await readServer(team, { rooms: withDays(new Set(rooms.values())), recs: false, signal }); server.v = vs;
    // The bookings the admin said yes to archiving without what was missing, each with what the question named.
    const without = opts.without instanceof Map ? opts.without : new Map();
    const pickName = (() => { const u = uniquer(); return n => u(n + '.zip').slice(0, -4); })(), when = dayText(new Date());
    for (const b of due) {
      if (signal.aborted) throw new Stopped();
      run.i++; run.title = titleOf(b);
      try { await one(b); } catch (e) { if (!(e instanceof Skip)) throw e; skip(b, e); }
    }
    async function one(b) {
      const plan = planBooking(team, b, rooms.get(b.id), server, pickName, without.has(b.id));
      daysInto(plan, b, server, without.has(b.id));   // (its shoot days' chats, B5b)
      if (without.has(b.id)) plan.leftOut = plan.holes || plan.missing.length || plan.dayGaps.length ? leftOutOf(plan) : null;   // (with what its days' chats leave out)
      if (plan.leftOut && !within(plan.leftOut, without.get(b.id))) {
        // More is missing than the question named (an upload or a message came between it and the yes): the yes was
        // not to that. Nothing is left out unasked: the card asks again, naming it all (rulings-7, 8).
        const leftOut = leftOutOf(plan), ready = await noteSkip(team, b.id, leftOut);
        const e = new Skip(`More of the chat of “${titleOf(b)}” could not be copied since you were asked: ${leftOutWords(leftOut)}. Nothing was deleted.`, 'more');
        if (ready) e.without = leftOut;
        throw e;
      }
      if ((plan.holes > 0 || plan.missing.length || plan.dayGaps.length) && !plan.leftOut) {
        // Not whole: skipped, and noted. Skipped again a day or more after the first time, the card offers to archive
        // it without what is missing, naming it (rulings-7, 8). Nothing is ever left out without that yes.
        const leftOut = leftOutOf(plan), ready = await noteSkip(team, b.id, leftOut);
        const g = plan.dayGaps[0], e = !plan.holes && !plan.missing.length ? new Skip(`The chat of “${g.title}” could not all be read and checked on this device (${g.holes ? plural(g.holes, 'message', 'messages') : plural(g.missing.length, 'file', 'files') + ' that no message names'}), so a copy would not be whole. Nothing was deleted. Tap again in a minute; if it stays, tell support@crowmade.app.`, 'holes')   // (a shoot day's chat, B5b)
          : plan.holes > 0 ? new Skip(`${plural(plan.holes, 'message', 'messages')} in the chat of “${titleOf(b)}” could not be read and checked on this device, so a copy would not be whole. Nothing was deleted. Tap again in a minute; if it stays, tell support@crowmade.app.`, 'holes')
          : new Skip(`The server holds ${plural(plan.missing.length, 'file', 'files')} of the chat of “${titleOf(b)}” that no message names, so a copy would not be whole. Nothing was deleted. Tell support@crowmade.app.`, 'missing');
        if (ready) e.without = leftOut;
        throw e;
      }
      const texts = (n, of) => [textEntry('README.txt', ARCHIVE_README(team, b, when, n, of, plan.leftOut)), ...plan.texts.map(([name, text]) => textEntry(name, text))];
      const total = zipBytes([...texts(1, 1), ...plan.files]);
      const onBytes = n => { run.got += n; if (run.got - (run.told || 0) > MiB || run.got >= run.of) { run.told = run.got; tell(); } };
      if (how === 'drive') {
        step(`Sending “${plan.name}.zip” to ${drive.account}’s Google Drive…`, 0, total); run.told = 0;
        const up = await toDrive(drive, plan.name + '.zip', signal), made = await writeZip(team, [...texts(1, 1), ...plan.files], up.write, { signal, onBytes }), got = await up.close();
        if (made.bad.length) throw new Skip(badWords(b, made.bad, `“${got.name || plan.name + '.zip'}” in Google Drive is without it. `), 'unopened');
        // The copy is confirmed: Google names the file and its size, and the size is the bytes that were written.
        if (!got.id || got.size !== made.size || got.written !== made.size) throw new Trouble(`Google Drive holds “${plan.name}.zip” at another size than was sent (${bytesText(got.size)} instead of ${bytesText(made.size)}). Nothing was deleted: delete that file in Drive and tap Archive now again.`, 'size');
        step(`Deleting the chat and files of “${titleOf(b)}” from the team’s server…`);
        await confirmOne(b, plan, made.size, `Google Drive, folder “${FOLDER}”, file “${got.name}”`);
      } else if (folder) {
        step(`Saving “${plan.name}.zip”…`, 0, total); run.told = 0;
        const fh = await folder.getFileHandle(plan.name + '.zip', { create: true }), out = await toHandle(fh);
        let made; try { made = await writeZip(team, [...texts(1, 1), ...plan.files], out.write, { signal, onBytes }); await out.close(); } catch (e) { await out.abort(); throw e; }
        if (made.bad.length) throw new Skip(badWords(b, made.bad, `“${plan.name}.zip” in the folder is without it. `), 'unopened');
        run.saved.push({ b, plan, size: made.size, names: [plan.name + '.zip'], where: `This device, folder “${folder.name}”, file “${plan.name}.zip”` });
      } else {
        // No stream to disk here: the zip is made in parts of a fixed size, each a zip of its own, and handed over whole.
        const fixed = zipBytes(texts(9, 9)), parts = planParts(plan.files, partSize(opts), fixed), names = [];
        let size = 0;
        for (let p = 0; p < parts.length; p++) {
          const name = plan.name + (parts.length > 1 ? '-' + (p + 1) : '') + '.zip', list = [...texts(p + 1, parts.length), ...parts[p]];
          run.parts = parts.length;
          step(parts.length > 1 ? `Making “${name}” (part ${p + 1} of ${parts.length})…` : `Making “${name}”…`, 0, zipBytes(list)); run.told = 0;
          const out = toBlob(), made = await writeZip(team, list, out.write, { signal, onBytes });
          if (made.bad.length) throw new Skip(badWords(b, made.bad, names.length ? `${names.join(', ')} ${names.length > 1 ? 'were' : 'was'} saved without it. ` : ''), 'unopened');
          if (!(await saveBlob(out.close(), name))) throw new Trouble(`“${name}” was not saved. Nothing was deleted.`, 'unsaved');
          names.push(name); size += made.size;
        }
        run.saved.push({ b, plan, size, names, where: `This device, ${names.length > 1 ? plural(names.length, 'file', 'files') + ' “' + names[0] + '” to “' + names[names.length - 1] + '”' : 'file “' + names[0] + '”'}` });
      }
    }
  } catch (e) {
    run.error = e instanceof Stopped ? 'Stopped.' : wordsOf(e);
  }
  // Saved to this device: only the person can say that the copy is where they can find it. Without their yes nothing
  // is deleted, however long it waits.
  if (how === 'device' && run.saved.length) {
    const names = run.saved.flatMap(s => s.names);
    run.step = ''; run.got = run.of = 0;
    const yes = await new Promise(res => { run.ask = { names, answer: res }; tell(); announce(names.length === 1 ? `Is ${names[0]} saved where you can find it?` : `Are these ${names.length} files saved where you can find them?`); });
    run.ask = null;
    if (yes) {
      try { for (const s of run.saved) { run.step = `Deleting the chat and files of “${titleOf(s.b)}” from the team’s server…`; tell(); try { await confirmOne(s.b, s.plan, s.size, s.where); } catch (e) { if (!(e instanceof Skip)) throw e; skip(s.b, e); } } } catch (e) { run.error = wordsOf(e); }
    } else run.kept = true;
  }
  run.on = false; run.step = ''; run.stop = null;
  tell();
  const left = run.skipped.length ? ` ${plural(run.skipped.length, 'booking was', 'bookings were')} not archived: ${run.skipped.map(s => s.words).join(' ')}` : '';
  announce(run.done.length ? `${plural(run.done.length, 'booking', 'bookings')} archived.` + left + (run.error ? ' ' + run.error : '') : (left.trim() + (run.error ? ' ' + run.error : '')).trim() || 'Nothing was archived.');
}

// What archiving would free, as far as this device can tell from the chats it can read (an estimate: the server
// counts the sealed bytes). Worked out a chat at a time once the card shows who waits; a chat with no message costs
// no request, and a very long one is read only so far ("more than").
const ESTIMATE_PAGES = 20;
async function estimate(team, due, draw) {
  const known = new Set(team.rooms().map(r => r.room));
  for (const b of due) {
    if (team !== T) return;
    const room = roomIds.get(b.id) || await roomOfId(team, b.id).catch(() => '');
    if (!room) continue;
    roomIds.set(b.id, room);
    if (freed.has(room)) continue;
    if (!known.has(room)) { freed.set(room, { n: 0, more: false }); continue; }
    let n = 0, before = 0, more = false;
    try {
      for (let i = 0; ; i++) {
        const page = (await sync.room(team, room, before ? { before } : {})).filter(m => !m.pending && m.seq > 0);
        if (!page.length || (before && page[0].seq >= before)) break;
        for (const m of page) n += utf8(m.text || '').length + 300 + (m.files || []).reduce((s, f) => s + (Number(f.size) || 0) + 16 * (Number(f.n) || 1) + 300, 0);
        before = page[0].seq;
        if (before <= 1) break;
        if (i + 1 >= ESTIMATE_PAGES) { more = true; break; }
      }
    } catch { continue; }
    freed.set(room, { n, more });
  }
  if (team === T) draw();
}

/* ------------------------------------------- the team's archive rule (idea 23) ------------------------------------------- */
const ruleOf = team => (team && team.archiveRule ? team.archiveRule() : { auto: false, months: BILLING.archiveMonths });
const today = () => ymd(new Date());
const autoNote = team => { const x = (team && team._) || {}; return (x.settings && x.settings.archAuto) || {}; };
async function keepAuto(team, note) { const x = team._; if (!x || !x.db) return; x.settings = { ...(x.settings || {}), archAuto: note }; await x.db.put('meta', 'settings', x.settings).catch(() => {}); }
let autoWatch = null, autoBusy = false;
const autoOff = () => { if (autoWatch) { try { autoWatch(); } catch { /* gone */ } } autoWatch = null; };
const autoSoon = () => { setTimeout(() => autoRun().catch(e => console.warn('org:', e)), 0); };
// The automatic run: the admin's device, the rule on, something waiting, not yet today on this device, and Google
// signed in without a window. A run that cannot sign in says so on the card (and tries again tomorrow, or at a tap).
async function autoRun() {
  const team = T;
  if (autoBusy || !team || !team.can('admin') || (R && R.on) || !ruleOf(team).auto || !dueOf(team).length) return false;
  if (autoNote(team).day === today()) return false;
  autoBusy = true;
  try {
    let ok = true; try { await silentToken(); } catch { ok = false; }
    await keepAuto(team, { day: today(), signIn: !ok });
    if (!ok || team !== T) { tell(); return false; }
    await archiveRun('drive', { auto: true });
    return true;
  } finally { autoBusy = false; }
}
// The rule on the admin's card: what it is, in words, and the two choices (each written to team:main at once).
function ruleEls(team, rule, busy, redraw) {
  const mo = plural(rule.months, 'month', 'months'), note = autoNote(team);
  const words = rule.auto ? `Bookings are archived automatically ${mo} after they end, to your Google Drive, when this device opens the team.` + (note.signIn && note.day === today() ? ' Google Drive needs you to sign in again: tap Archive now, or sign in to Google in Settings.' : '') : `Bookings are archived ${mo} after they end, when you tap Archive now.`;
  const save = async (auto, months) => { try { await team.admin.archiveRule({ auto, months }); redraw(); autoSoon(); } catch (e) { toast('The archive rule could not be saved. ' + wordsOf(e)); } };
  const months = h('select', { 'aria-label': 'Archive bookings this long after they end', disabled: busy, onchange: e => save(rule.auto, Number(e.target.value)) }, KEEP.archiveMonths.map(m => h('option', { value: String(m), selected: m === rule.months }, plural(m, 'month', 'months') + ' after they end')));
  const auto = h('input', { type: 'checkbox', checked: rule.auto, disabled: busy, onchange: e => save(e.target.checked, rule.months) });
  return h('div', { class: 'org-arch-rules' }, h('p', { class: 'small org-arch-rule' }, words),
    h('label', { class: 'small' }, 'Archive ', months), h('label', { class: 'check small' }, auto, h('span', null, 'Archive automatically to my Google Drive')));
}

/* -------------------------------------------------------- the card -------------------------------------------------------- */
// A booking the run left waiting: why, in words, and the way into its chat (where the admin can delete a message whose
// file does not open, and see what came while it was being archived).
const openChat = (id, title) => import('./chat.js').then(async c => { await c.start(); c.open({ booking: id, title }); }).catch(e => console.warn('org:', e));
// A booking skipped for the same reason on two runs a day or more apart can be archived without what is missing: the
// card names it and asks once (rulings-7, 8).
let askWithout = '';
const skippedEls = (run, opts = {}) => run.skipped.map(s => h('div', { class: 'org-arch-skipped' }, h('p', { class: 'org-arch-bad small', role: 'alert' }, s.words),
  h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Open the chat of “${s.title}”`, 'data-fk': 'org-arch-chat-' + s.id, onclick: () => openChat(s.id, s.title) }, 'Open its chat'),
  s.without && !run.on && !run.ask ? (askWithout === s.id
    ? h('div', { class: 'org-arch-without', role: 'group', 'aria-label': 'Archive without them' },
      h('p', { class: 'small org-arch-ask' }, `Archive “${s.title}” without ${leftOutWords(s.without)}? They are left out of the copy and deleted from the team’s server with the chat. The copy’s README and chat.json list them.`),
      h('div', { class: 'org-actions' },
        h('button', { class: 'btn danger small', type: 'button', 'data-fk': 'org-arch-without-yes-' + s.id, onclick: () => { askWithout = ''; archiveRun(run.how || 'drive', { ...opts, without: new Map([[s.id, s.without]]) }); } }, 'Archive without them'),
        h('button', { class: 'btn ghost small', type: 'button', 'data-fk': 'org-arch-without-no-' + s.id, onclick: () => { askWithout = ''; tell(); } }, 'Not now')))
    : h('button', { class: 'btn ghost small', type: 'button', 'data-fk': 'org-arch-without-' + s.id, onclick: () => { askWithout = s.id; tell(); } }, 'Archive without them')) : null));
// card(el, opts) → destroy(): the Team page's Archive card. For the admin: what waits, the two ways to archive, the run
// and its progress; for everyone: the bookings that were archived. opts is for tests ({ partBytes }: the size of a part).
export function card(el, opts = {}) {
  const box = h('section', { class: 'card org-arch', 'aria-label': 'Archive' });
  let dead = false, shownDue = '', asked = null;
  const btn = (label, cls, fn, more = {}) => h('button', { class: 'btn ' + cls, type: 'button', onclick: fn, ...more }, label);
  const draw = () => {
    if (dead || !T) return;
    const admin = T.can('admin'), due = admin ? dueOf(T) : [], old = T.archived().sort((a, b) => (b.at || 0) - (a.at || 0)), run = R;
    // (the keyboard's place is kept: a redraw while a run moves must not take the focus off Stop)
    const fk = box.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.fk : '';
    box.replaceChildren(h('h2', null, 'Archive'));
    box.hidden = !admin && !old.length;
    if (admin) {
      const on = !!(run && run.on), who = namedAccount();
      const rule = ruleOf(T), mo = plural(rule.months, 'month', 'months');
      box.append(h('p', { class: 'org-arch-count' }, due.length ? `${plural(due.length, 'booking is', 'bookings are')} ready to archive.` : 'No booking is ready to archive.'),
        h('p', { class: 'muted small' }, due.length ? `They ended more than ${mo} ago and have left the lists. Archiving saves each one as a zip file (the booking, its chat and its files) and, once that copy is confirmed, deletes its chat and files from the team’s server.` : `A booking is ready ${mo} after its last day. It then leaves the lists and waits here until it is archived.`),
        ruleEls(T, rule, on, drawKept));
      if (due.length) {
        const sums = due.map(b => freed.get(roomIds.get(b.id))), all = sums.every(Boolean), total = all ? sums.reduce((n, f) => n + f.n, 0) : 0, more = all && sums.some(f => f.more);
        box.append(h('ul', { class: 'org-arch-list' }, due.slice(0, 5).map(b => h('li', { class: 'org-arch-item' }, h('b', null, titleOf(b)), h('span', { class: 'muted small' }, [b.client && b.title ? b.client : '', lastDay(b) ? 'ended ' + whenText(lastDay(b) + 'T12:00:00') : ''].filter(Boolean).join(' · ')))), due.length > 5 ? h('li', { class: 'muted small' }, `and ${due.length - 5} more`) : null));
        if (all) box.append(h('p', { class: 'muted small org-arch-frees' }, total > 0 ? `Archiving ${due.length === 1 ? 'it' : 'them'} frees ${more ? 'more than' : 'about'} ${sizeText(total)} of the team’s storage.` : (due.length === 1 ? 'Its chat holds' : 'Their chats hold') + ' nothing, so archiving frees no storage; it clears ' + (due.length === 1 ? 'it' : 'them') + ' from this list.'));
        if (!on && !(run && run.ask)) {
          box.append(h('p', { class: 'small org-arch-where' }, who ? `Archive now saves to ${who}’s Google Drive, in a folder called “${FOLDER}”.` : `Archive now saves to your Google Drive, in a folder called “${FOLDER}”: Google asks which account.`),
            h('div', { class: 'org-actions' },
              btn('Archive now', 'primary', () => archiveRun('drive', opts), { 'data-fk': 'org-arch-now' }),
              btn('Save to this device', 'ghost', () => archiveRun('device', opts), { 'data-fk': 'org-arch-device' }),
              who ? btn('Use another account', 'ghost small', () => archiveRun('drive', { ...opts, choose: true }), { 'data-fk': 'org-arch-other' }) : null),
            h('p', { class: 'muted small' }, (ruleOf(T).auto ? 'Nothing is deleted before its copy is confirmed.' : 'Nothing is archived until you tap, and nothing is deleted before its copy is confirmed.') + (canPickFolder() ? '' : ` On this device a large archive is saved in parts of ${sizeText(partSize(opts))}.`)));
        }
      }
      if (run && (run.on || run.ask || run.error || run.done.length || run.kept || run.skipped.length)) {
        const live = h('div', { class: 'org-arch-run', role: 'group', 'aria-label': 'Archiving' });
        if (run.on && !run.ask) {
          put(live, h('p', { role: 'status' }, (run.i ? `Booking ${run.i} of ${run.n}: ` : '') + run.step + (run.of ? ' ' + Math.min(100, Math.round(100 * run.got / run.of)) + '%' : '')),
            run.parts > 1 ? h('p', { class: 'small org-arch-parts' }, `This archive is saved in ${run.parts} parts.`) : null,
            run.of ? h('div', { class: 'org-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, Math.round(100 * run.got / run.of))), 'aria-label': 'This file' }, h('span', { style: `width:${Math.min(100, 100 * run.got / run.of)}%` })) : null,
            btn('Stop', 'ghost', () => run.stop && run.stop(), { 'data-fk': 'org-arch-stop' }));
        }
        if (run.ask) {
          const one = run.ask.names.length === 1;
          put(live, h('p', { class: 'org-arch-ask' }, one ? `Is “${run.ask.names[0]}” saved where you can find it?` : `Are these ${run.ask.names.length} files saved where you can find them?`),
            one ? null : h('ul', { class: 'org-arch-list' }, run.ask.names.map(n => h('li', { class: 'org-arch-item small' }, n))),
            run.error ? h('p', { class: 'small org-arch-bad' }, run.error + ' What was saved before that is listed here.') : null,
            ...skippedEls(run),
            h('p', { class: 'muted small' }, 'Saying yes deletes ' + (run.saved.length === 1 ? 'this booking’s' : 'these bookings’') + ' chat and files from the team’s server. This cannot be undone: open the ' + (one ? 'file' : 'files') + ' first if you are not sure.'),
            h('div', { class: 'org-actions' }, btn(one ? 'Yes, delete it from the team' : 'Yes, delete them from the team', 'danger', () => run.ask && run.ask.answer(true), { 'data-fk': 'org-arch-yes' }), btn('Not yet', 'ghost', () => run.ask && run.ask.answer(false), { 'data-fk': 'org-arch-no' })));
        }
        if (!run.on && !run.ask) {
          if (run.done.length) live.append(h('p', { class: 'org-arch-done', role: 'status' }, `${plural(run.done.length, 'booking', 'bookings')} archived` + (run.auto ? ' automatically, by the team’s rule,' : '') + (run.how === 'drive' && run.account ? ` to ${run.account}’s Google Drive` : '') + (run.freed ? `: ${sizeText(run.freed)} of the team’s storage freed.` : '.')));
          if (run.kept) live.append(h('p', { class: 'org-arch-kept', role: 'status' }, 'Nothing was deleted. The bookings wait here until their copy is confirmed.'));
          put(live, ...skippedEls(run, opts));
          if (run.error && !(run.kept && run.error === 'Stopped.')) live.append(h('p', { class: 'org-arch-bad', role: 'alert' }, run.error + (run.done.length || /Nothing was deleted|nothing was deleted/.test(run.error) ? '' : ' Nothing was deleted.')));
        }
        box.append(live);
      }
    }
    if (old.length) box.append(h('details', { class: 'org-arch-old' }, h('summary', null, `Archived bookings (${old.length})`), h('ul', { class: 'org-arch-list' }, old.map(a => h('li', { class: 'org-arch-item' }, h('b', null, a.title || a.client || 'Booking'), h('span', { class: 'muted small' }, [a.date ? a.date + (a.endDate && a.endDate > a.date ? ' to ' + a.endDate : '') : '', a.at ? 'archived ' + whenText(a.at) : '', a.size ? sizeText(a.size) : ''].filter(Boolean).join(' · ')), a.where ? h('span', { class: 'small' }, a.where) : null)))));
    if (fk) { const again = [...box.querySelectorAll('[data-fk]')].find(x => x.dataset.fk === fk) || box.querySelector('.org-arch-run button'); if (again) again.focus({ preventScroll: true }); }
    // the question arrives with the keyboard on the answer that deletes nothing
    if (run && run.ask && asked !== run.ask && box.isConnected) { asked = run.ask; const no = box.querySelector('[data-fk="org-arch-no"]'); if (no) no.focus({ preventScroll: true }); }
    // what archiving would free is worked out once the card shows who waits (reads only; nothing is archived by it)
    const key = due.map(b => b.id).join();
    if (admin && due.length && key !== shownDue) { shownDue = key; estimate(T, due, drawKept).catch(e => console.warn('org:', e)); }
  };
  const drawNow = () => { if (T && !dead) draw(); }, drawKept = () => unpressed(drawNow);   // (not under a press: a run that moves must not take Stop away)
  cards.add(drawKept);
  const offs = T ? [T.on('change', drawKept), T.on('billing', drawKept), T.on('gone', drawKept)] : [];
  el.append(box);
  css().then(drawKept);
  return () => { if (dead) return; dead = true; cards.delete(drawKept); for (const off of offs) { try { off(); } catch { /* gone */ } } box.remove(); };
}

/* -------------------------------------------------- Download everything -------------------------------------------------- */
const LIST_WORDS = { bookings: 'bookings', crew: 'crew', gear: 'equipment', kits: 'kits', venues: 'venues', insurance: 'insurance policies', logs: 'timecode logs', projectTemplates: 'job types', myRoles: 'crew roles', projects: 'projects', teamTemplates: 'team templates', availability: 'people\'s days', approvals: 'approvals', rateCards: 'rate cards', teamPay: 'pay and running costs', gearWishes: 'gear wish list', crewTeams: 'crew teams', companies: 'companies' }; // (crewTeams, companies: Contacts, 1.8.0; projects, teamTemplates: B4a; availability, approvals: B4b; rate cards: B4c; teamPay, gear wish list: Team Budget)
const SINGLE_WORDS = { templates: 'checklist templates', billing: 'invoice and quote settings', priceList: 'the price list' };
const MONEY_OF = Object.fromEntries(Object.entries(MONEY_SPLIT).map(([kind, r]) => [kind, r.into]));
// team.json: what this member holds, in the shape of a Vdex backup. A list of a page they do not have is left out
// altogether (an import replaces every list a file carries: a list that is not there is left alone), and so are hours,
// the calendar link and the business details, which are each person's own.
// A client's billing address and tax number go into the file only with Money, as they show (proto.js BILLING_FIELDS).
const unbilled = (kind, rec, body, scopes) => { if (scopes.includes('money') || !Object.prototype.hasOwnProperty.call(BILLING_FIELDS, kind) || !BILLING_FIELDS[kind].some(f => Object.prototype.hasOwnProperty.call(rec, f))) return rec; const out = rec === body ? { ...rec } : rec; for (const f of BILLING_FIELDS[kind]) delete out[f]; return out; };
function teamJson(team, recs) {
  const scopes = ['team', ...team.me.pages, ...(team.can && team.can('clients') ? ['clients'] : [])], data = { version: (team.db && team.db.version) || 1, updatedAt: Date.now() }, carried = [], settings = [];   // (clients: client contacts and companies, where this member sees them: Contacts, 1.8.0)
  for (const [list, kind] of Object.entries(LIST_KIND)) {
    if (!scopes.includes(scopeOfKind(kind)) || list === 'claims' || (['crewTeams', 'companies'].includes(list) && !scopes.includes('clients'))) continue;   // (expense claims are sealed for the claimant and the Money holders: they stay on the Team page, never in this file)
    data[list] = []; carried.push(list);
    for (const [rid, body] of recs) {
      if (!rid.startsWith(kind + ':') || !body || typeof body !== 'object') continue;
      const money = MONEY_OF[kind] ? recs.get(MONEY_OF[kind] + ':' + rid.slice(kind.length + 1)) : null;
      const rec = MONEY_OF[kind] ? joinMoney(kind, body, scopes.includes('money') ? money : null, kind === 'crew' && scopes.includes('clients') ? recs.get('cli:' + rid.slice(kind.length + 1)) : undefined).record : body;
      // (an item's value and price an older Vdex kept in its own record, before the team was marked: with Money only, as the page shows them)
      if (kind === 'gear' && rec !== body && scopes.includes('money') && !(recs.get('team:main') || {}).gearVals) for (const f of MONEY_SPLIT.gear.fields) if (Object.prototype.hasOwnProperty.call(body, f) && !(money && Object.prototype.hasOwnProperty.call(money, f))) rec[f] = body[f];
      data[list].push(unbilled(kind, rec, body, scopes));
    }
    // A client alone has no crew card: their client part, with their money (Contacts, 1.8.0; split.js join).
    if (kind === 'crew' && scopes.includes('clients')) for (const [rid, body] of recs) {
      if (!rid.startsWith('cli:') || !body || typeof body !== 'object' || recs.get('crew:' + rid.slice(4))) continue;
      const rec = joinMoney('crew', null, scopes.includes('money') ? recs.get(MONEY_OF.crew + ':' + rid.slice(4)) : null, body).record;
      if (rec) data[list].push(unbilled(kind, rec, body, scopes));
    }
  }
  for (const [field, rid] of Object.entries(SINGLE_KIND)) { if (field === 'profile') continue; const body = recs.get(rid); if (body && typeof body === 'object' && scopes.includes(scopeOfKind(rid.split(':')[0]))) { data[field] = body; settings.push(field); } }
  return { data, carried, settings, lacking: Object.keys(LIST_KIND).filter(l => !carried.includes(l) && !['rateCards', 'teamPay', 'claims', 'gearWishes'].includes(l)) };   // (a personal Vdex has no rate cards, team pay, claims or wish list to leave alone: B4c, Team Budget)
}
const EVERYTHING_README = (team, made, n, of, names) => {
  const j = made.json, can = j.carried.includes('bookings') || j.carried.includes('gear');
  const counts = j.carried.map(l => `${j.data[l].length} ${LIST_WORDS[l]}`).join(', ');
  return [
    `Vdex: everything ${person(team.me.mid)} can read in ${team.name || 'the team'}`,
    `Downloaded ${dayText(new Date())}.`,
    ...(of > 1 ? ['', `This is part ${n} of ${of} (${names.join(', ')}). Each part opens by itself; the records and the chats are in part 1, the files are spread over the parts.`] : []),
    '',
    `team.json       The team’s records, in the shape of a Vdex backup: ${counts || 'no lists'}.`,
    'chats/          One file for each chat: every message in order, who wrote it and when, and the names of its files.',
    'files/          The photos and files sent in the chats, in a folder for each chat.',
    'profile.json    The team’s business details, where it has set any. They are kept out of team.json, so an import',
    '                leaves your own alone.',
    'members.json    The people in the team, as your device knows them.',
    'archived.json   The bookings that were archived, and where their copies went.',
    `${UNOPENED}   Only there when a file of a chat could not be opened on this device: it says which.`,
    '',
    'This is an ordinary zip file: any unzip tool opens it.',
    ...(made.refused ? ['', `${plural(made.refused, 'record or message', 'records or messages')} on the server could not be verified by this device and ${made.refused === 1 ? 'was' : 'were'} left out.`] : []),
    '',
    'OPENING team.json IN A PERSONAL VDEX',
    ...(can ? [
      'Settings > Import backup in a personal Vdex opens team.json. Read this first: importing REPLACES, in that Vdex,',
      `every list the file carries: ${j.carried.map(l => LIST_WORDS[l]).join(', ')}${j.settings.length ? ', and these settings: ' + j.settings.map(s => SINGLE_WORDS[s]).join(', ') : ''}.`,
      'Whatever is in that Vdex in those lists and not in this file is deleted from it.',
      `It leaves alone what the file does not carry: hours, the calendar link, your own business details${j.lacking.length ? ', and ' + j.lacking.map(l => LIST_WORDS[l]).join(', ') + ' (not among your pages in this team)' : ''}.`,
      'So import it into an empty Vdex, or save a backup of your own Vdex first.',
    ] : [
      'team.json cannot be opened with Import backup: Vdex opens a backup only if it holds a list of bookings or of',
      'equipment, and neither Bookings nor Equipment is among your pages in this team. It is still a plain text file',
      'that any editor shows.',
    ]),
    'Chats, files, members and archived bookings have no place in a personal Vdex: they stay in this zip.',
    '',
  ].join('\r\n');
};
// Everything, laid out as it will be in the zip. → { texts(n, of, names) → entries, files: entries, json, refused, counts }
async function planEverything(team, server) {
  const json = teamJson(team, server.recs), inZip = uniquer(), chats = [], fileEntries = [];
  const bookings = new Map();
  for (const [rid, body] of server.recs) if (rid.startsWith('booking:') && body) { const room = await roomOfId(team, rid.slice(8)).catch(() => ''); if (room) bookings.set(room, body); }
  for (const c of team.sharedChats ? team.sharedChats() : []) if (!bookings.has(c.room)) { const sb = team.shared().find(v => v.id === c.id); if (sb) bookings.set(c.room, sb); } // (a freelancer's or guest's: the bookings shared with them, B2)
  let messages = 0;
  for (const [room, msgs] of [...server.msgs].sort((a, b) => (a[0] === ROOM_GENERAL ? -1 : b[0] === ROOM_GENERAL ? 1 : a[0] < b[0] ? -1 : 1))) {
    if (!scopeOfRoom(room)) continue;
    const dept = room.startsWith('d.') && team.depts ? team.depts().find(d => 'd.' + d.id === room) : null; // a department's room (B2, idea 8)
    const b = bookings.get(room), title = dayTitle(room, bookings) || (room === ROOM_GENERAL ? 'General' : room.startsWith('d.') ? 'Department ' + (dept ? dept.name : room.slice(2, 8)) : b ? ((lastDay(b) || '') + ' ' + titleOf(b)).trim() : 'A booking that was deleted (' + room.slice(2, 8) + ')');
    const base = fileName(title, 80), folder = inZip('files/' + base + '/').replace(/\/$/, ''), own = uniquer();
    const chat = chatOf(msgs, n => folder + '/' + own(n), title);
    chats.push(textEntry(inZip('chats/' + base + '.json'), chat.json)); fileEntries.push(...chat.files); messages += msgs.length;
  }
  const members = team.members().map(m => ({ name: m.name, email: m.email, role: m.role, pages: m.pages, state: m.state, ...(m.depts && m.depts.length ? { departments: m.depts.map(id => ((team.depts ? team.depts() : []).find(d => d.id === id) || {}).name).filter(Boolean) } : {}) })), archived = team.archived();
  // The team's business details are a record like any other, so they are in the download; they are kept out of
  // team.json, where an import would put them in the place of the person's own.
  const profile = server.recs.get(SINGLE_KIND.profile);
  const fixedTexts = [textEntry('team.json', JSON.stringify(json.data, null, 2)), ...(profile && typeof profile === 'object' ? [textEntry('profile.json', JSON.stringify(profile, null, 2))] : []), textEntry('members.json', JSON.stringify(members, null, 2)), textEntry('archived.json', JSON.stringify(archived, null, 2)), ...chats];
  const made = { json, refused: server.refused };
  return { readme: (n, of, names) => textEntry('README.txt', EVERYTHING_README(team, made, n, of, names)), texts: fixedTexts, files: fileEntries, json, refused: server.refused, counts: { records: server.recs.size, messages, files: fileEntries.length, chats: chats.length } };
}
// everythingRun(opts): from the button's click, and only from there. With a save picker (desktop Chrome and Edge) the
// zip is one file, written to disk as it is made; elsewhere it is made in parts of a fixed size, each saved as it is
// ready, and the screen says how many parts there are.
async function everythingRun(opts, show) {
  const team = T;
  if (!team || (E && E.on)) return show();
  const ctl = new AbortController(), signal = ctl.signal, base = `vdex-${slug(team.name)}-${ymd(new Date())}`;
  const run = E = { on: true, step: 'Getting ready…', got: 0, of: 0, parts: 0, saved: [], blobs: [], bad: [], error: '', done: false, counts: null, stop: () => ctl.abort(), draw: () => {} };
  const listOf = bad => (bad.length ? textEntry(UNOPENED, unopenedText(bad)) : null);
  const step = (text, got = 0, of = 0) => { run.step = text; run.got = got; run.of = of; run.draw(); };
  let handle = null, pickErr = null;
  // (the save picker opens from the tap, before anything else is waited for)
  if (canPickFile()) { try { handle = await window.showSaveFilePicker({ id: 'vdex-everything', suggestedName: base + '.zip', types: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }] }); } catch (e) { pickErr = e; } }
  show();
  try {
    if (pickErr) { if (pickErr.name === 'AbortError') throw new Stopped(); throw pickErr; }
    step('Reading your team’s records and messages from the server…');
    const server = await readServer(team, { signal, onProgress: n => { run.step = `Reading your team’s records and messages from the server… ${n.toLocaleString()} so far`; run.draw(); } });
    const plan = await planEverything(team, server);
    run.counts = plan.counts;
    let told = 0; const onBytes = n => { run.got += n; if (run.got - told > MiB || run.got >= run.of) { told = run.got; run.draw(); } };
    if (handle) {
      const list = [plan.readme(1, 1, []), ...plan.texts, ...plan.files];
      step(`Writing “${handle.name}”…`, 0, zipBytes(list)); told = 0;
      const out = await toHandle(handle);
      let made; try { made = await writeZip(team, list, out.write, { signal, onBytes, tail: listOf }); await out.close(); } catch (e) { await out.abort(); throw e; }
      run.bad.push(...made.bad);
      run.saved.push({ name: handle.name, size: made.size });
    } else {
      const max = partSize(opts), fixed = zipBytes([plan.readme(99, 99, Array(99).fill(base + '-99.zip'))]);
      // The records and the chats come first, in part 1; the files follow, as many to a part as fit.
      const parts = planParts([...plan.texts, ...plan.files], max, fixed), names = parts.map((p, i) => base + (parts.length > 1 ? '-' + (i + 1) : '') + '.zip');
      run.parts = parts.length;
      for (let p = 0; p < parts.length; p++) {
        const list = [plan.readme(p + 1, parts.length, names), ...parts[p]];
        step(parts.length > 1 ? `Making part ${p + 1} of ${parts.length}: “${names[p]}”…` : `Making “${names[p]}”…`, 0, zipBytes(list)); told = 0;
        const out = toBlob(), made = await writeZip(team, list, out.write, { signal, onBytes, tail: p === parts.length - 1 ? b => listOf([...run.bad, ...b]) : null }), blob = out.close();
        run.bad.push(...made.bad);
        const ok = await saveBlob(blob, names[p]);
        run.saved.push({ name: names[p], size: made.size, unsaved: !ok });
        // The last part stays at hand, so it can be saved again if the browser or the phone did not keep it.
        run.blobs = [{ name: names[p], blob }];
        run.draw();
      }
    }
    run.done = true;
  } catch (e) { run.error = e instanceof Stopped ? 'Stopped. What was saved so far is not the whole download.' : wordsOf(e); }
  run.on = false; run.step = ''; run.stop = null;
  run.draw();
  announce(run.done ? 'Download everything is finished.' : run.error);
}
// everythingButton(opts) → the button. One tap, and never by itself; it works in every billing state. opts are for
// tests ({ partBytes }: the size of a part).
export function everythingButton(opts = {}) {
  const b = h('button', { class: 'btn ghost org-everything-btn', type: 'button' }, 'Download everything');
  b.addEventListener('click', () => {
    let s = null;
    const body = h('div', { class: 'org-everything' });
    const draw = () => {
      const run = E; if (!run) return;
      const fk = body.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.fk : '';
      body.replaceChildren(h('p', { class: 'muted small' }, 'A zip file with every record, message and file you can read in this team, and a README that says what is in it. Nothing in the team changes.'));
      if (run.on) put(body, h('p', { role: 'status', class: 'org-everything-step' }, run.step + (run.of ? ' ' + Math.min(100, Math.round(100 * run.got / run.of)) + '%' : '')),
        run.of ? h('div', { class: 'org-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, Math.round(100 * run.got / run.of))), 'aria-label': 'This file' }, h('span', { style: `width:${Math.min(100, 100 * run.got / run.of)}%` })) : null);
      if (run.parts > 1) body.append(h('p', { class: 'org-everything-parts' }, `This download is in ${run.parts} parts of up to ${sizeText(partSize(opts))} each: ${run.saved.length} of ${run.parts} saved.`));
      if (run.saved.length) body.append(h('ul', { class: 'org-arch-list' }, run.saved.map(f => h('li', { class: 'org-arch-item' }, h('b', null, f.name), h('span', { class: 'muted small' }, sizeText(f.size) + (f.unsaved ? ' · not saved yet' : ''))))));
      if (run.done) body.append(h('p', { class: 'org-everything-done', role: 'status' }, `Done: ${plural(run.counts.records, 'record', 'records')}, ${plural(run.counts.messages, 'message', 'messages')} in ${plural(run.counts.chats, 'chat', 'chats')} and ${plural(run.counts.files, 'file', 'files')}. Open README.txt in the zip before importing team.json anywhere.`));
      if (run.done && run.bad.length) body.append(h('p', { class: 'org-everything-unopened', role: 'status' }, `${plural(run.bad.length, 'file', 'files')} could not be opened on this device and ${run.bad.length === 1 ? 'is' : 'are'} not wholly in this copy: ${run.bad.map(e => `${e.from}’s “${e.file.name || 'file'}” in ${e.chat}`).join('; ')}. “${UNOPENED}” in the zip lists ${run.bad.length === 1 ? 'it' : 'them'}.`));
      if (run.error) body.append(h('p', { class: 'org-arch-bad', role: 'alert' }, run.error));
      const tools = h('div', { class: 'org-actions' });
      if (run.on) tools.append(h('button', { class: 'btn ghost', type: 'button', 'data-fk': 'org-all-stop', onclick: () => run.stop && run.stop() }, 'Stop'));
      for (const f of run.blobs) tools.append(h('button', { class: 'btn ghost', type: 'button', 'data-fk': 'org-all-again', onclick: async () => { const ok = await saveBlob(f.blob, f.name); const row = run.saved.find(x => x.name === f.name); if (row && ok) { row.unsaved = false; draw(); } } }, run.saved.some(x => x.name === f.name && x.unsaved) ? `Save “${f.name}”` : `Save “${f.name}” again`));
      if (!run.on) tools.append(h('button', { class: 'btn primary', type: 'button', 'data-fk': 'org-all-close', onclick: () => s && s.close() }, 'Close'));
      body.append(tools);
      if (fk) { const again = [...body.querySelectorAll('[data-fk]')].find(x => x.dataset.fk === fk) || body.querySelector('.org-actions button'); if (again) again.focus({ preventScroll: true }); }
    };
    // (the run's progress is not drawn under a press: it would take Stop away, and its click with it)
    const drawKept = () => unpressed(draw);
    const show = () => { if (s) return; const run = E; s = sheet('Download everything', body, { dismissOnBackdrop: false, onClose: () => { if (run && run.draw === drawKept) { run.draw = () => {}; run.shown = false; } } }); if (run) { run.draw = drawKept; run.shown = true; } draw(); };
    // already on its way: its progress (once on screen), never a second download
    if (E && E.on) { if (!E.shown) show(); return; }
    css().then(() => {}); everythingRun(opts, show);
  });
  return b;
}

/* ------------------------------------------------- what the shell calls ------------------------------------------------- */
// start(): once the team is open. It loads the styles and nothing else: no run begins here.
export async function start() {
  const team = space.current();
  if (team !== T) { T = team; R = null; E = null; account = ''; gToken = null; freed.clear(); roomIds.clear(); autoOff(); if (team) autoWatch = team.on('sync', () => autoSoon()); }
  await css();
  autoSoon();
}
// waiting() → how many bookings wait for the admin to archive them (0 for a member): the Team tab's dot.
export function waiting() { return T && T.can('admin') ? T.archiveDue().length : 0; }
// bannerText(b) → the line a booking's page carries for its last 30 days on the lists, or ''.
export function bannerText(b) {
  const last = b && typeof b === 'object' ? lastDay(b) : '';
  if (!last) return '';
  const [y, m, d] = last.split('-').map(Number), due = new Date(y, m - 1 + ruleOf(T).months, d), today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((due - today) / 864e5);
  return days > 0 && days <= BILLING.archiveNoticeDays ? `This booking will be archived on ${dayText(due)}. It leaves the lists that day.` : '';
}
// offers(el) → destroy(): what the last week's banner and sheet offer: for the admin, the archive of everything that
// is due; for everyone, Download everything. Each begins with its own tap.
export function offers(el, opts = {}) {
  const box = h('div', { class: 'org-offers' });
  let off = () => {}, closeCard = null;
  const draw = () => {
    const n = waiting();
    box.replaceChildren();
    put(box,
      n ? h('div', { class: 'org-offer' }, h('p', null, `${plural(n, 'booking is', 'bookings are')} ready to archive.`), h('button', { class: 'btn primary', type: 'button', onclick: () => {
        // The tap starts the run (the sign-in window opens from it); the card, in a sheet, shows it.
        const host = h('div', null); let destroy = () => {};
        const s = sheet('Archive', host, { dismissOnBackdrop: false, onClose: () => destroy() });
        destroy = card(host, opts); closeCard = s.close;
        archiveRun('drive', opts);
      } }, 'Archive now')) : null,
      h('div', { class: 'org-offer' }, h('p', null, 'Keep a copy of everything you can read in this team.'), everythingButton(opts)));
  };
  if (T) off = T.on('change', () => unpressed(draw));
  el.append(box); css().then(draw);
  return () => { off(); if (closeCard) closeCard(); box.remove(); };
}
