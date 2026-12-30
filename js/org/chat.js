// Vdex for Organisations: chat (docs/organisations-design.md §9, §5.6, §18, §19). A team's General room and the chat of
// each booking: the thread, the composer, photos and files, @mentions, unread counts, edit and delete.
//
// Nothing here reads or writes the server or the cache by itself. A message goes through the outbox
// (js/org/outbox.js), which seals it and sends it once; a file through js/org/files.js, sealed in chunks before a
// byte leaves; what is shown comes from js/org/sync.js, opened and verified. So nothing of a message or a file is
// ever stored or sent in plain by this file, and a message written offline waits and goes once.
//
// The shell (js/org/shell.js) calls start() once the team is open, and fills its slots with slot(), open() and
// card(); pages ask unread(). A room is named by its id (`g`, or `b.<the booking's scrambled id>`), or by its booking:
// wherever `room` is taken, `{ booking: <a booking or its id> }` does too.
import { h, sheet, toast, announce, hold, fmtTime, covered } from '../util.js';
import * as U from '../util.js';
import * as native from '../native.js';
import * as space from './space.js';
import * as sync from './sync.js';
import * as outbox from './outbox.js';
import * as live from './live.js';
import * as files from './files.js';
import * as image from './image.js';
import { pack, treeHash } from './smaller.js';
import { levelPick, reviewPick, canReview } from './smaller-ui.js';
import * as idb from './idb.js';
import * as api from './api.js';
import { blindOf } from './keys.js';
import { LIMITS, ROOM_GENERAL, roomOfBooking, scopeOfRoom } from './proto.js';
import { dayOfRoom } from './proto.js';   // (B5b: a shoot day's room)
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const KEEP_FULL = 8 * 1024 * 1024;     // a downloaded file up to this size is kept (sealed) for offline reading
const NET = ['offline', 'timeout', 'server', 'not-ready', 'closed', 'busy', 'busy-day', 'cancelled'];
const MiB = 1024 * 1024;
let T = null;                          // the team chat was started for
let offs = [];                         // what start() listens to
const threads = new Set();             // the threads on screen
const jobs = new Map();                // messages with files that are still on their way: id → job
const drafts = new Map();              // what was typed and not sent, by room (kept while Vdex is open)
const said = new Map();                // room → the unread count last announced, and the mention last toasted
let uid = 0;
const NO_PAGE = 'Bookings isn’t one of your pages in this team, so this chat isn’t either.';
// Small drawings for the buttons (fixed text of this file, never anything a teammate sent).
const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">${d}</svg>`;
const ICON = {
  clip: svg('<path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>'),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>'),
  file: svg('<path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z"/><path d="M14 3v4h4"/>'),
  play: svg('<path d="M8 5l11 7-11 7z"/>'),
};

/* ------------------------------------------------------ small things ------------------------------------------------------ */
// The stylesheet of chat and the archive, loaded once, before the first screen is drawn.
let cssReady = null;
const css = () => cssReady || (cssReady = new Promise(res => {
  if (document.querySelector('link[data-org-css="chat"]')) return res();
  const l = h('link', { rel: 'stylesheet', href: new URL('./chat.css', import.meta.url).href, 'data-org-css': 'chat' });
  l.onload = l.onerror = () => res(); document.head.append(l);
}));
const bytesText = n => (n >= 1024 * MiB ? (n / (1024 * MiB)).toFixed(1) + ' GB' : n >= MiB ? (n / MiB).toFixed(n >= 10 * MiB ? 0 : 1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes');
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const chars = text => [...text].length;                         // characters, as the limit counts them
const dayKey = at => { const d = new Date(at); return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate(); };
function dayLabel(at) {
  const d = new Date(at), today = new Date(), y = new Date(); y.setDate(y.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return 'Today';
  if (dayKey(d) === dayKey(y)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}
// A teammate as the thread names them: the name the admin gave, else the part of their address before the @.
// (A freelancer or guest is given the names of those who wrote in a booking's chat shared with them: B2.)
const sharedName = mid => { for (const c of (T && T.sharedChats ? T.sharedChats() : [])) if (c.who[mid]) return c.who[mid]; return ''; };
const person = mid => { const m = T && T.member(mid), n = m ? m.name || (m.email ? m.email.split('@')[0] : '') : ''; return n || sharedName(mid) || (m ? 'A teammate' : 'Someone who left'); };
// The member a device belongs to, by the team's log as this device has verified it.
const memberOfDevice = did => { const ms = (T && T.state && T.state.members) || {}; return Object.keys(ms).find(mid => ms[mid].devices && Object.prototype.hasOwnProperty.call(ms[mid].devices, did)) || ''; };
const online = () => api.online();
const inFront = () => document.visibilityState !== 'hidden' && !covered();
// Why the team takes no new message just now (read-only, removed, deleted…), in the team's own words; '' when it does.
// (B5b: a thread may be shut by its own words, a deleted shoot day's: mount's opts.shut)
const shutTeam = () => shutWhy();
const shutWhy = () => { if (!T) return 'Your team is not open on this device.'; if (T.me && T.me.role === 'guest') return 'As a guest you can read this chat, not write in it.'; const a = T.allows('chat'); return a === true ? '' : String(a); };

/* --------------------------------------------------------- rooms --------------------------------------------------------- */
const bookingsNow = () => (T && T.db && Array.isArray(T.db.bookings) ? T.db.bookings : []);
// A booking's room is named by the booking's scrambled id, which the team's engine keeps (the id itself is never sent).
// A freelancer's or guest's device holds no booking: the rooms of those shared with it come with the shares (B2).
const sharedChats = () => (T && T.sharedChats ? T.sharedChats() : []);
const roomOfId = id => { const k = T && T._ && T._.ridKey ? T._.ridKey.get('booking:' + id) : ''; return k ? roomOfBooking(k) : ((sharedChats().find(c => c.id === id && !c.day) || {}).room || ''); };   // (not one of its shoot days' rooms: B5b)
async function roomOfIdSlow(id) {
  const had = roomOfId(id); if (had) return had;
  const ring = T && T._ && T._.ring && T._.ring.bookings;
  return ring ? roomOfBooking(await blindOf(ring.blind, 'booking:' + id)) : '';
}
const bookingOfRoom = room => bookingOfRoom0((dayOfRoom(room) || { booking: room }).booking);   // (a shoot day's room: its booking's, B5b)
const bookingOfRoom0 = room => bookingsNow().find(b => roomOfId(b.id) === room) || (() => { const c = sharedChats().find(x => x.room === room); return c && T.shared ? T.shared().find(b => b.id === c.id) || null : null; })();
// (A department's room is its admins' and members' only, as the server keeps it: proto.js mayRoom, B2.)
const deptOk = (room, role) => !String(room).startsWith('d.') || role === 'admin' || role === 'member';
const mayRead = room => { const s = scopeOfRoom(room); return !!T && !!s && (((s === 'team' || T.can(s)) && deptOk(room, T.me.role)) || (s === 'bookings' && sharedChats().some(c => c.room === room))); };
const titleOf = (room, b) => (room === ROOM_GENERAL ? 'General' : (b && (b.title || b.client)) || 'Booking chat');
// What a slot was asked for → { room, title }. room '' while a booking's room cannot be named yet.
function resolve(opts) {
  const o = typeof opts === 'string' ? { room: opts } : opts || {};
  if (o.booking !== undefined && o.booking !== null) {
    const id = typeof o.booking === 'object' ? o.booking.id : o.booking, b = bookingsNow().find(x => x.id === id) || (typeof o.booking === 'object' ? o.booking : null);
    return { id, room: roomOfId(id), title: o.title || titleOf('', b) };
  }
  const room = o.room === undefined ? ROOM_GENERAL : String(o.room);
  return { room, title: o.title || titleOf(room, bookingOfRoom(room)) };
}
// The members who can read a room: everyone for General; the admin and those with Bookings for a booking's chat.
const readers = room => { if (!T) return []; const out = T.members().filter(m => m.state === 'member' && deptOk(room, m.role) && (scopeOfRoom(room) === 'team' || m.role === 'admin' || m.pages.includes(scopeOfRoom(room)))), c = sharedChats().find(x => x.room === room); if (c) for (const mid of Object.keys(c.who)) if (!out.some(m => m.mid === mid)) out.push({ mid, name: c.who[mid], email: '' }); return out; };

// The rooms of the bookings in the lists, for a member who may read them.
// (with the rooms of their shoot days: B5b)
const liveRooms = () => { const s = liveRooms0(); for (const c of T ? T.rooms() : []) { const d = dayOfRoom(c.room); if (d && s.has(d.booking) && mayRead(c.room)) s.add(c.room); } return s; };
const liveRooms0 = () => new Set([...(mayRead('b.' + 'A'.repeat(22)) ? bookingsNow().map(b => roomOfId(b.id)).filter(Boolean) : []), ...sharedChats().map(c => c.room)]);
// unread(room) → { n, mention } for one room; with no room, the totals: { n, mention, general, bookings, departments }
// (departments: the chats of the departments this member is in, B2). A room of
// a page this member lacks counts for nothing, and neither does the chat of a booking that has left the lists (asked
// for by its room too, so a booking's Chat button and the tabs never disagree).
export function unread(room) {
  const none = room === undefined ? { n: 0, mention: false, general: 0, bookings: 0, departments: 0 } : { n: 0, mention: false };
  if (!T) return none;
  const all = T.rooms();
  if (room !== undefined) {
    const r = resolve(room).room, c = r && mayRead(r) && (r === ROOM_GENERAL || r.startsWith('d.') || liveRooms().has(r)) ? all.find(x => x.room === r) : null;
    return c ? { n: c.n, mention: !!c.mention } : none;
  }
  const live = liveRooms(), me = T.members().find(m => m.mid === T.me.mid), mine = new Set(((me && me.depts) || []).map(id => 'd.' + id));
  const out = { ...none };
  for (const c of all) {
    if (c.room === ROOM_GENERAL) out.general += c.n; else if (live.has(c.room)) out.bookings += c.n; else if (mine.has(c.room) && mayRead(c.room)) out.departments += c.n; else continue;
    out.mention = out.mention || !!c.mention;
  }
  out.n = out.general + out.bookings + out.departments;
  return out;
}

/* ------------------------------------------------- messages with files ------------------------------------------------- */
// A message with photos or files is a job: each file is made ready (a photo smaller, with its thumbnail), sealed and
// sent in chunks, and when the server has them all the message that names them goes through the outbox. The job is
// kept beside its room (`msgs`, sealed like everything there), so a reload loses nothing that had begun: the chunks of
// a file that was being sent wait in the cache and the same sealed bytes go again. A file that had not begun cannot be
// kept (it is the person's own file, and only they can pick it again).
const jobKey = j => [j.room, 'j', j.id];
const jobOut = j => ({ id: j.id, room: j.room, text: j.text, mentions: j.mentions, original: j.original, level: j.level, review: !!j.review, at: j.at, items: j.items.map(i => ({ name: i.name, type: i.type, size: i.size, fid: i.fid || '', desc: i.desc || null, thumb: i.thumb || '', w: i.w || 0, h: i.h || 0, secs: i.secs || 0, state: i.state === 'done' ? 'done' : i.fid ? 'up' : 'wait' })) });
const keepJob = async j => { try { await (await idb.open()).put('msgs', jobKey(j), jobOut(j)); } catch { /* the cache is closed: the job goes on in memory */ } };
// (the job's lock is let go only once the job has left the cache: a tab that waits for it then finds it gone)
const dropJob = async j => { jobs.delete(j.id); if (j.waitCtl) j.waitCtl.abort(); try { await (await idb.open()).del('msgs', jobKey(j)); } catch { /* closed */ } touch(j.room); if (j.free) j.free(); };
// A job as the cache keeps it, made ready to go on: a file that had not begun cannot (the person's own file is gone).
const fromKept = kept => ({ ...kept, items: kept.items.map(i => ({ ...i, file: null, state: i.state === 'done' ? 'done' : i.fid ? 'up' : 'lost' })), state: 'wait', error: '', running: false, loaded: true });
// One tab sends a job: the one that holds the job's own lock (a Web Lock, held until the job is let go or the tab
// closes). Another tab of the same browser (§5.7: the outbox and everything that talks to the server belong to one
// tab) shows the job as being sent in another window, with nothing to press, and waits for the lock. When it gets it,
// the job has either gone (that window sent it) or is still in the cache (that window closed first): then it goes on
// here. Where there are no Web Locks only one tab can open the team, so the job is this tab's.
const hasLocks = () => typeof navigator !== 'undefined' && !!navigator.locks && typeof navigator.locks.request === 'function';
function claim(j, wait = false) {
  if (j.owned) return Promise.resolve(true);
  if (!hasLocks()) { j.owned = true; return Promise.resolve(true); }
  return new Promise(res => {
    navigator.locks.request('vdex-chat-job-' + j.id, wait ? { signal: j.waitCtl.signal } : { ifAvailable: true }, lock => {
      if (!lock) { res(false); return undefined; }
      j.owned = true; res(true);
      return new Promise(free => { j.free = () => { j.owned = false; j.free = null; free(); }; });
    }).catch(() => res(false));
  });
}
async function take(j) {
  if (j.taking) return;
  j.taking = true;
  try {
    if (await claim(j)) return runJob(j);
    j.state = 'other'; j.error = ''; touch(j.room);
    j.waitCtl = new AbortController();
    if (!(await claim(j, true)) || jobs.get(j.id) !== j) { if (j.free) j.free(); return; }   // no longer waited for (another team)
    let kept = null; try { kept = await (await idb.open()).get('msgs', jobKey(j)); } catch { /* closed */ }
    if (!kept) { jobs.delete(j.id); if (j.free) j.free(); touch(j.room); return; }            // the other window sent it
    Object.assign(j, fromKept(kept)); runJob(j);
  } finally { j.taking = false; }
}
// A job taken up from the cache may have reached the outbox already: Vdex closed between handing its message over and
// letting the job go (two writes). Then its message is there, sent or waiting: the one that names its files, or with
// no files the one with its very words written after it. It is not sent again.
async function handedOver(team, j, list) {
  const fids = new Set(list.map(f => f.fid));
  let there; try { there = await sync.room(team, j.room); } catch { return false; }
  return there.some(m => m.mine && !m.gone && (fids.size ? (m.files || []).some(f => fids.has(f.fid)) : !(m.files || []).length && m.text === j.text && m.at >= j.at));
}
const thumbBudget = n => Math.max(LIMITS.thumbMinBytes, Math.floor(LIMITS.thumbsBytes / Math.max(1, n)));
const isPhoto = f => /^image\/(jpeg|png|webp|gif|heic|heif|avif|bmp)$/i.test(f.type || '') || /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(f.name || '');
const isVideo = f => /^video\//i.test(f.type || '') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name || '');
const isPdf = f => /^application\/pdf$/i.test(f.type || '') || /\.pdf$/i.test(f.name || '');   // B5c (§15.20)
const WHY = {
  'quota-files': 'Your team’s storage for files is full. Ask your admin to archive old bookings or add seats.',
  'quota-free': 'Vdex’s storage for teams that have not paid yet is full for now. Try again later, or ask your admin to buy the team’s licence.',
  'quota-text': 'Your team’s storage for messages is full. Ask your admin.',
  'file-size': 'A file in chat can be at most 200 MB.', 'file-gone': 'A file it named was not kept on the server: send it again.',
  'read-only': 'Your team is read-only, so nothing new can be sent.', 'over-seats': 'Your team has more members than seats, so nothing new can be sent until your admin sorts it out.',
  forbidden: 'You can’t write in this chat any more.', 'too-large': 'It is too long to send as one message.',
  removed: 'You are no longer in this team.', ended: 'This team has been deleted.',
};
// members.js and billing.js word what they share with the Team page (a file the server no longer has; the team's
// closed line, team.line()): fetched when the chat starts, with words of this file's own until they have arrived.
let M = null, B = null;
const helpers = () => { if (!M) import('./members.js').then(m => { M = m; }, () => {}); if (!B) import('./billing.js').then(m => { B = m; }, () => {}); };
const whyText = (code, files) => (code === 'file-gone' && M && M.fileGone && files && files.length ? M.fileGone(files) : WHY[code]) || 'The server did not take it (' + code + ').';
// What a member is told where they would type, while changes cannot go to the team: team.line()'s words.
const closedLine = () => { try { return (T && B && B.closedLine(T)) || ''; } catch { return ''; } };

function runJob(j) {
  if (j.running || !T) return;
  if (!j.owned) { take(j); return; }
  j.running = true; j.state = 'run'; j.error = ''; j.ctl = new AbortController();
  const team = T, signal = j.ctl.signal;
  const level = j.level || (j.original ? 'original' : 'standard');   // Make smaller (§9.6.1); a job kept by an older Vdex has `original` only
  j.notes = [];                                                      // why a PDF or video went as it was, this run (B5c)
  (async () => {
    const pics = j.items.filter(i => isPhoto(i) || isVideo(i)).length;
    for (const it of j.items) {
      if (it.state === 'done' || it.state === 'lost') continue;
      const onProgress = p => { it.fid = it.fid || p.fid; it.n = p.n; it.sent = p.sent; if (!it.kept) { it.kept = true; keepJob(j); } touch(j.room, true); };
      if (it.fid) {                                                   // begun before a reload: the same sealed chunks go again
        try { it.state = 'up'; it.desc = await files.resume(team, it.fid, { onProgress, signal }); } catch (e) { if (e && e.name === 'ApiError' && e.code === 'not-found') { it.state = 'lost'; it.fid = ''; continue; } throw e; }
      } else if (!it.file) { it.state = 'lost'; continue; } else {
        it.state = 'prep'; touch(j.room, true);
        let blob = it.file;
        if (isPhoto(it)) { const p = await image.prepare(it.file, { level, budget: thumbBudget(pics) }); blob = p.blob; if (p.thumb) { it.thumb = p.thumb; it.w = p.w; it.h = p.h; } const ext = { 'image/jpeg': /\.jpe?g$/i, 'image/webp': /\.webp$/i, 'image/png': /\.png$/i }[blob.type]; if (blob !== it.file && ext && !ext.test(it.name)) it.name = it.name.replace(/\.[A-Za-z0-9]{2,5}$/, '') + (blob.type === 'image/jpeg' ? '.jpg' : '.' + blob.type.slice(6)); }
        else if (isVideo(it)) { const p = await image.poster(it.file, { budget: thumbBudget(pics) }); if (p) { it.thumb = p.thumb; it.w = p.w; it.h = p.h; it.secs = p.secs; } if (it.review) blob = await reviewOf(j, it, level, signal); }
        else if (isPdf(it) && level !== 'original') { const P = await import('./pdf.js'), r = await P.shrink(it.file, { level, signal, onProgress: f => { it.prog = f; touch(j.room, true); } }); blob = r.blob; if (r.why) (j.notes = j.notes || []).push(it.name + ': ' + P.WHY[r.why]); }   // B5c (§15.20): a PDF made smaller, or sent as it was and the person told why
        // Make smaller (§9.6.1): any other file is packed without loss where that saves room, unless it is to go untouched
        // (packed, and with its hash, only once every device of the team reads them: an older Vdex refuses the message)
        const packs = team.packs !== false, packed = packs && !isPhoto(it) && !isVideo(it) && level !== 'original' ? await pack(blob) : null, hash = packs ? await treeHash(blob) : '';
        if (signal.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
        it.state = 'up'; touch(j.room, true);
        it.desc = await files.upload(team, { room: j.room, blob: packed ? packed.blob : blob, name: it.name, type: blob.type || it.type, ...(packed ? { z: packed.z, raw: blob.size } : {}), hash, onProgress, signal });
      }
      it.state = 'done'; it.file = null; it.made = null; await keepJob(j); touch(j.room, true);
    }
    const lost = j.items.filter(i => i.state === 'lost');
    if (lost.length && !j.goWithout) { j.state = 'lost'; j.error = (lost.length === 1 ? lost[0].name + ' was' : plural(lost.length, 'file', 'files') + ' were') + ' not kept while Vdex was closed. Add ' + (lost.length === 1 ? 'it' : 'them') + ' again in a new message, or send this one without.'; return; }
    const list = j.items.filter(i => i.state === 'done' && i.desc).map(i => ({ ...i.desc, ...(i.thumb ? { thumb: i.thumb } : {}), ...(i.w && i.h ? { w: i.w, h: i.h } : {}), ...(i.secs ? { secs: i.secs } : {}) }));
    if ((list.length || j.text.trim()) && !(j.loaded && await handedOver(team, j, list))) await outbox.message(team, { room: j.room, text: j.text, mentions: j.mentions, files: list });
    const saved = j.items.reduce((n, i) => n + (i.state === 'done' && i.desc ? Math.max(0, (Number(i.size) || 0) - (Number(i.desc.size) || 0)) : 0), 0);
    if (saved >= 1024 || (j.notes && j.notes.length)) toast((saved >= 1024 ? 'Saved ' + bytesText(saved) : '') + (j.notes && j.notes.length ? (saved >= 1024 ? '. ' : '') + j.notes.join(' ') : ''));   // what Make smaller kept off the team's storage (§9.6.1), and why a PDF or video went as it was (B5c)
    await dropJob(j);
  })().catch(e => {
    if (signal.aborted) return;                                       // stopped by the person: said where it was stopped
    const code = e && e.name === 'ApiError' ? e.code : '';
    if (NET.includes(code)) { j.state = 'wait'; j.error = ''; }      // no connection: it goes on by itself when there is one
    else { j.state = 'err'; j.error = code ? whyText(code) : e && e.name === 'SmallerError' ? e.message : 'This file could not be read on this device.'; if (!code) console.warn('org:', e); toast('Your message was not sent. ' + j.error); }
  }).finally(() => { j.running = false; touch(j.room); });
}
// B5c (§15.20): a review copy of a video, made on this device (review.js, loaded only now), sent instead of the original
// only because the person chose it; the original is only read. Its name says what it is ('… (review copy, 1080p).mp4'):
// every Vdex shows a file's name, and a saved copy keeps it, so no new key travels in the message (an older Vdex reads it).
// Where a copy cannot be made or would not be smaller, the original goes (said why), unless it is over 200 MB.
// What came of it is kept on the item (`made`) and its name is always made from the original's (`orig`), so a send that
// is tried again (no connection, Try again) neither makes the copy a second time nor names it twice.
async function reviewOf(j, it, level, signal) {
  const R = await import('./review.js');
  it.orig = it.orig || it.name;
  const m = it.made || (it.made = await makeReview(R, it, level, signal, j.room));
  it.name = m.copy ? R.reviewName(it.orig, m.copy) : it.orig; if (m.copy && it.thumb) { it.w = m.copy.w; it.h = m.copy.h; }
  if (m.why) j.notes.push(it.name + ': ' + m.why);
  return m.copy ? m.copy.blob : it.file;
}
async function makeReview(R, it, level, signal, room) {
  it.making = true; touch(room, true);
  try {
    const c = await R.reviewCopy(it.file, { level: level === 'high' ? 'high' : 'standard', signal, onProgress: f => { it.prog = f; touch(room, true); } });
    return { copy: { blob: c.blob, w: c.w, h: c.h, type: c.type }, why: c.sound === 'dropped' ? R.WHY.dropped : '' };
  } catch (e) {
    if (signal.aborted || (e && e.name === 'AbortError')) throw e;
    const why = (e && e.name === 'VideoError' && R.WHY[e.code]) || R.WHY.codec;
    if (it.file.size > LIMITS.fileBytes) throw Object.assign(new Error(it.orig + ' is larger than 200 MB, and ' + why.charAt(0).toLowerCase() + why.slice(1)), { name: 'SmallerError' });
    return { copy: null, why: why + ' The original was sent.' };
  } finally { it.making = false; it.prog = 0; }
}
async function discardJob(j) {
  if (j.ctl) j.ctl.abort();
  for (const it of j.items) if (it.fid) { try { await files.cancel(T, it.fid); } catch { /* the server frees an upload nobody finished */ } }
  await dropJob(j);
}
const wakeJobs = () => { for (const j of jobs.values()) if (j.state === 'wait' && !j.running) runJob(j); };
// At a start: the jobs a reload interrupted are taken up again.
async function loadJobs() {
  let db; try { db = await idb.open(); } catch { return; }
  for (const { key } of await db.all('msgs', { keys: true })) {
    if (!Array.isArray(key) || key[1] !== 'j' || jobs.has(key[2])) continue;
    const kept = await db.get('msgs', key); if (!kept) continue;
    const j = fromKept(kept);
    jobs.set(j.id, j); runJob(j);
  }
}

/* -------------------------------------------------------- files -------------------------------------------------------- */
const sizeOf = f => (f.z ? f.raw : f.size);   // what the person gets back (a packed file is unpacked as it comes: §9.6.1)
const safeThumb = t => (typeof t === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(t) ? t : '');
// How a downloaded file is shown: only what the page can show without running anything in it. Everything else is saved.
// What may be shown in the page: a picture or a video of the kinds below, in an <img> or a <video> and nowhere else.
// The type is the sender's word, so anything else (a page, a drawing with scripts in it, a document) is only ever
// saved, by name and size, and no file is ever opened as a page of Vdex.
const SHOWN = { 'image/jpeg': 'img', 'image/png': 'img', 'image/webp': 'img', 'image/gif': 'img', 'video/mp4': 'video', 'video/webm': 'video', 'video/quicktime': 'video' };
const showAs = f => SHOWN[String(f.type || '').toLowerCase()] || '';
// The whole file, opened: from this device's cache where it was kept, else from the server, chunk by chunk.
async function fullFile(f, onProgress) {
  let db = null; try { db = await idb.open(); } catch { /* closed */ }
  const kept = db ? await db.get('blobs', [f.fid, 'full']).catch(() => undefined) : undefined;
  if (kept && kept.length === sizeOf(f)) return new Blob([kept], { type: f.type || 'application/octet-stream' });
  const blob = await files.download(T, f, { onProgress });
  if (db && blob.size <= KEEP_FULL) db.put('blobs', [f.fid, 'full'], new Uint8Array(await blob.arrayBuffer())).catch(() => {});
  return blob;
}
// Saved where the person chooses (the phone app's own sheet), or handed to the browser's downloads. Never opened as a
// page: a file is whatever a teammate sent.
async function saveBlob(blob, name) {
  const plainName = String(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'file';
  if (native.isApp) { try { return await native.files.save(plainName, blob, 'application/octet-stream'); } catch (e) { toast('Could not save: ' + (e.message || e)); return false; } }
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' })), a = h('a', { href: url, download: plainName });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60e3);
  return true;
}
async function openFile(f, btn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  btn.focus({ preventScroll: true });                                 // what opens over the thread gives the focus back to this file (not every browser focuses a tapped button)
  const note = btn.querySelector('.org-file-note'), was = note ? note.textContent : '';
  try {
    const blob = await fullFile(f, p => { if (note) note.textContent = 'Getting it… ' + Math.round(100 * p.got / p.n) + '%'; });
    const kind = showAs(f);
    if (!kind) { if (await saveBlob(blob, f.name)) toast('Saved ' + f.name); return; }
    const url = URL.createObjectURL(new Blob([blob], { type: String(f.type).toLowerCase() }));
    const view = kind === 'img' ? h('img', { class: 'org-view', src: url, alt: f.name }) : h('video', { class: 'org-view', src: url, controls: true, playsInline: true });
    sheet(f.name || 'File', h('div', { class: 'org-viewer' }, view, h('div', { class: 'org-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (await saveBlob(blob, f.name)) toast('Saved ' + f.name); } }, 'Save a copy'), h('span', { class: 'muted small' }, bytesText(sizeOf(f))))), { onClose: () => URL.revokeObjectURL(url) });
  } catch (e) {
    const code = e && e.name === 'ApiError' ? e.code : '';
    toast(NET.includes(code) ? 'This file is not on this device yet, and there is no connection to get it.' : code === 'not-found' ? 'This file is no longer on the team’s server.' : 'This file could not be opened: it is not what its message says.');
  } finally { delete btn.dataset.busy; if (note) note.textContent = was; }
}
// The room a picture takes in a message is known before it is drawn (its shape travels with it), so a thread does not
// jump as its pictures appear: at most 14 rem on its longer side.
const picBox = f => { const w = Number(f.w) || 0, hh = Number(f.h) || 0; if (!(w > 0 && hh > 0)) return null; const k = 14 / Math.max(w, hh); return `aspect-ratio:${w}/${hh};width:${(w * k).toFixed(2)}rem`; };
// A review copy says so under it (B5c, §15.20: its name, '… (review copy, 1080p).mp4', is what marks it).
const reviewTag = n => { const m = /\(review copy, (\d{3,4})p\)\.(mp4|webm)$/.exec(n || ''); return m ? 'Review copy, ' + m[1] + 'p' : ''; };
function fileEl(f) {
  const thumb = safeThumb(f.thumb), video = showAs(f) === 'video', pic = !!thumb && !!showAs(f);
  const label = (pic ? (video ? 'Open video ' : 'Open photo ') : 'Open file ') + f.name + ', ' + bytesText(sizeOf(f));
  const b = h('button', { class: 'org-file' + (pic ? ' pic' : ''), type: 'button', 'aria-label': label, title: f.name, 'data-fk': 'org-file-' + f.fid },
    pic ? h('img', { src: thumb, alt: '', style: picBox(f) }) : h('span', { class: 'org-file-ico', 'aria-hidden': 'true', html: video ? ICON.play : ICON.file }),
    pic && video ? h('span', { class: 'org-file-play', 'aria-hidden': 'true' }, '▶' + (f.secs ? ' ' + Math.floor(f.secs / 60) + ':' + String(Math.round(f.secs % 60)).padStart(2, '0') : '')) : null,
    h('span', { class: 'org-file-words' }, pic ? null : h('span', { class: 'org-file-name' }, f.name || 'File'), h('span', { class: 'org-file-note muted small' }, (video && reviewTag(f.name) ? reviewTag(f.name) + ' · ' : '') + bytesText(sizeOf(f)))));
  b.addEventListener('click', () => openFile(f, b));
  return b;
}

/* ------------------------------------------------------- a thread ------------------------------------------------------- */
// An edit or a deletion of a message this device already holds comes over the socket. A device that polls, or that
// was away when it was made, hears nothing of it from a pull (a pull says only each room's last number). So a thread
// asks for its room's newest page again when it opens and, while this device polls, after each poll; what it brings
// is verified like any other message, and a version this device has already seen is never taken again.
// sure: room → the room's last number as this device counted it when a fetch of the room's newest page last came back.
// A number up to it with no message behind it is one the server did not give or this device refused: it never comes,
// and a reader may read past it. A number above it may be a message that simply has not been fetched yet.
const asking = new Set(), sure = new Map();
const countOf = room => { const c = T && T.rooms().find(x => x.room === room); return c ? c.seq : 0; };
async function fresh(room) {
  const team = T, x = team && team._;
  if (!x || typeof x.tail !== 'function' || asking.has(room) || !online()) return;   // (in a tab that follows, the leading tab asks: space.js x.tail)
  asking.add(room);
  const counted = countOf(room); let got = false;
  try { await x.tail(room); got = true; } catch (e) { if (!(e && (e.name === 'ApiError' || (x.sync.Stop && e instanceof x.sync.Stop)))) console.warn('org:', e); } finally { asking.delete(room); }
  if (team !== T) return;
  if (got) sure.set(room, Math.max(sure.get(room) || 0, counted));
  touch(room);
}
// Threads of a room are told when something of theirs changed. `soft`: only a job's progress moved.
function touch(room, soft = false) { for (const t of threads) if (t.room === room) t.changed(soft); }

function mount(el, opts = {}) {
  const shutWhy = () => opts.shut || shutTeam();   // (B5b: a deleted shoot day's chat is read only)
  const compact = !!opts.compact, id = ++uid;
  let { room, title } = resolve(opts);
  const held = new Map();                                             // seq → a message that has its place
  let waiting = [], dead = false, turn = 0, noMore = false, mark0 = null, lastSeen = 0, editing = null, tray = [], picks = [], level = '', atEnd = true, endSeen = false, menu = null, drawn = false, loadingOlder = false, keepTop = null;
  const list = h('div', { class: 'org-chat-list', role: 'list', 'aria-label': 'Messages in ' + title, tabindex: '0' });
  const end = h('div', { class: 'org-chat-end', 'aria-hidden': 'true' });
  const foot = h('div', { class: 'org-chat-foot' });
  const root = h('div', { class: 'org-chat' + (compact ? ' compact' : ''), 'data-room': room }, list, foot);
  const t = { room, changed: soft => { if (soft) return softly(); refresh(); } };
  if (opts.pin) root.prepend(opts.pin);   // (what is pinned at its top: a shoot day's call time, place and weather, B5b)
  let softTimer = 0; const softly = () => { if (!softTimer) softTimer = setTimeout(() => { softTimer = 0; if (!dead) render(); }, 150); };

  /* ---- what the thread holds ---- */
  const entry = () => (T && T.rooms().find(x => x.room === room)) || null;
  const mark = () => { const c = entry(); return c ? c.read : 0; }, roomSeq = () => { const c = entry(); return c ? c.seq : 0; };
  // How far reading this room may go beyond its newest message here. A message this device refused (it did not verify)
  // keeps its number and is never shown: reading the room reads past it, so a count never waits on a message that will
  // not come. But only a number the room's newest page came back without (`sure`), and never a message held back until
  // its key arrives: a number the device has simply not fetched yet is a message that will come, and must stay unread.
  let known = 0, askedFor = 0;
  const top = () => Math.max(0, ...held.keys());
  async function readable(counted) {
    let n = Math.min(counted, sure.get(room) || 0), from = top() + 1;
    if (n < from) return 0;
    try { for (const { key, value } of await (await idb.open()).all('msgs', { from: [room, from], to: [room, n] })) if (Array.isArray(key) && typeof key[1] === 'number' && !(value && value.ok)) { n = Math.min(n, key[1] - 1); break; } } catch { return 0; }
    return n;
  }
  async function refresh() {
    if (dead || !T || !room) return;
    const my = ++turn, counted = roomSeq();
    let page; try { page = await sync.room(T, room); } catch (e) { if (e && (e.name === 'CacheError' || e.name === 'ApiError')) return; throw e; }
    if (dead || my !== turn) return;
    const here = page.filter(m => !m.pending);
    if (!here.length) held.clear();
    const low = held.size ? Math.min(...held.keys()) : 0;
    for (const m of here) held.set(m.seq, m);
    // What is shown below the newest page is read again too (an edit or a deletion of an older message), as far as this
    // device keeps it.
    let from = here.length ? here[0].seq : 0;
    for (let i = 0; i < 4 && low && from > low; i++) {
      let older; try { older = await sync.room(T, room, { before: from }); } catch { break; }
      if (dead || my !== turn) return;
      if (!older.length) break;
      for (const m of older) held.set(m.seq, m);
      from = older[0].seq;
    }
    waiting = page.filter(m => m.pending);
    known = Math.max(known, await readable(counted));
    if (dead || my !== turn) return;
    // A count beyond what is here, not yet checked against the room's newest page: it is fetched once (a fetch that
    // fails leaves it unread, and the next pull asks again).
    if (counted > top() && counted > (sure.get(room) || 0) && counted > askedFor) { askedFor = counted; fresh(room); }
    if (mark0 === null) mark0 = mark();
    render();
  }
  async function older() {
    if (loadingOlder || noMore || !held.size || compact) return;
    const first = Math.min(...held.keys()); if (first <= 1) { noMore = true; return render(); }
    loadingOlder = true;
    try {
      const page = await sync.room(T, room, { before: first });
      if (dead) return;
      if (!page.length) noMore = true;
      for (const m of page) held.set(m.seq, m);
      // The message that was at the top stays where it was, whenever the page is drawn: at once, or after a press (a
      // scrollbar dragged to the top, a finger on the thread), when the draw comes later than this.
      keepTop = { focus: document.activeElement === list };
      render();
    } catch (e) { if (!(e && (e.name === 'ApiError' || e.name === 'CacheError'))) throw e; } finally { loadingOlder = false; }
  }

  /* ---- reading ---- */
  // A room is read when its thread is on screen, Vdex is in front, and the newest message has been in view (§9.4).
  // The Team page's card shows the latest lines beside the count; it reads nothing: the thread does.
  function seen() {
    if (compact || dead || !T || !endSeen || !inFront()) return;
    const n = Math.max(top(), known); if (n > mark() && n > lastSeen) { lastSeen = n; outbox.read(T, room, n).catch(() => {}); }
  }
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { endSeen = es.some(e => e.isIntersecting); seen(); }, { threshold: 0 }) : null;
  const onFront = e => { seen(); if (e && e.type === 'visibilitychange' && document.visibilityState === 'visible') fresh(room); };   // back in front: what changed meanwhile
  // A thread that was at its end stays there when its room changes (the composer grows, a phone's keyboard opens).
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (atEnd && drawn) list.scrollTop = list.scrollHeight; }) : null;

  /* ---- one message ---- */
  // While a menu is open the thread is not redrawn under it (a message that arrives must not close it or move it):
  // what came meanwhile is drawn when it closes.
  let stale = false;
  const closeMenu = () => { if (menu) { const m = menu; menu = null; m.el.remove(); m.btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', m.away, true); if (stale) { stale = false; queueMicrotask(render); } } };
  function openMenu(btn, items) {
    closeMenu();
    const el = h('div', { class: 'org-menu', role: 'menu', 'aria-label': 'What to do with this message' }, items.map(([label, fn, danger]) => h('button', { class: 'org-menu-item' + (danger ? ' danger' : ''), type: 'button', role: 'menuitem', tabindex: '-1', onclick: () => { closeMenu(); btn.focus({ preventScroll: true }); fn(); } }, label)));
    const away = e => { if (!el.contains(e.target) && e.target !== btn) closeMenu(); };
    el.addEventListener('keydown', e => {
      const all = [...el.querySelectorAll('[role=menuitem]')], at = all.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); btn.focus({ preventScroll: true }); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
      else if (e.key === 'Tab') closeMenu();
    });
    btn.after(el); btn.setAttribute('aria-expanded', 'true');
    menu = { el, btn, away }; document.addEventListener('pointerdown', away, true);
    if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    el.querySelector('[role=menuitem]').focus();
  }
  const copy = text => { (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'))).then(() => toast('Copied'), () => toast('Could not copy on this device')); };
  function askDelete(m) {
    const mine = m.mine;
    const s = sheet('Delete this message?', h('div', { class: 'org-ask' },
      h('p', null, mine ? 'It is deleted for everyone in this chat, and its files with it. This cannot be undone.' : `This is ${person(m.mid)}’s message. It is deleted for everyone in this chat, and its files with it. The chat will say you deleted it.`),
      h('div', { class: 'org-actions' },
        h('button', { class: 'btn danger', type: 'button', onclick: () => { s.close(); outbox.message(T, { room, id: m.id, gone: true }).catch(failedToQueue); } }, 'Delete message'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Keep it'))));
  }
  const failedToQueue = e => { toast(e && e.name === 'ApiError' && e.code === 'not-found' ? 'That message is no longer here.' : 'That could not be done just now. Try again.'); };
  // What the person may do with a message. The server and every device check the same (§9.5).
  function actionsOf(m, o) {
    const out = [], shut = !!shutWhy(), admin = T.can('admin');
    if (o.text) out.push(['Copy text', () => copy(o.text)]);
    if (o.job || o.failed) return out;
    if (m.pending && m.seq === 0 && m.ver === 1 && !shut) out.push(['Don’t send', () => outbox.message(T, { room, id: m.id, gone: true }).catch(failedToQueue), true]);
    if (m.pending || m.gone || m.sys || shut) return out;
    if (m.mine || admin) {
      out.push([m.mine ? 'Edit' : `Edit ${person(m.mid)}’s message`, () => startEdit(m)]);
      out.push([m.mine ? 'Delete' : `Delete ${person(m.mid)}’s message`, () => askDelete(m), true]);
    }
    return out;
  }
  function textOf(m) {
    const marks = (m.mentions || []).map(mid => '@' + person(mid)).filter(s => s.length > 1).sort((a, b) => b.length - a.length);
    if (!marks.length || !m.text) return [m.text];
    return m.text.split(new RegExp('(' + marks.map(esc).join('|') + ')', 'g')).map((part, i) => (i % 2 ? h('span', { class: 'org-mention' }, part) : part));
  }
  // m: a message as sync.room() gives it; o: what waits on top of it (an edit, a deletion, a refusal), or a job.
  function msgEl(m, o = {}) {
    const mine = m.mine, who = mine ? 'You' : person(m.mid), when = fmtTime(new Date(m.at));
    const gone = o.going ? false : m.gone, text = o.text !== undefined ? o.text : m.text, fl = o.files || m.files || [];
    const notes = [];
    if (m.sys) return h('div', { class: 'org-msg sys', role: 'listitem', tabindex: '-1', 'data-id': m.id }, m.sys === 'archived' ? 'This booking was archived.' : m.text || m.sys);
    if (gone) { const by = memberOfDevice(m.by); notes.push(by && by !== m.mid ? 'Deleted by ' + person(by) : ''); }
    else if (m.edited && !o.wait) notes.push(m.edited.by && m.edited.by !== m.mid ? 'Edited by ' + person(m.edited.by) : 'Edited');
    if (o.wait) notes.push(o.wait);
    const body = h('div', { class: 'org-msg-body' },
      gone ? h('p', { class: 'org-msg-text muted' }, h('em', null, 'Message deleted')) : text ? h('p', { class: 'org-msg-text' }, textOf({ ...m, text })) : null,
      !gone && fl.length ? h('div', { class: 'org-msg-files' }, fl.map(f => (f.fid && f.key ? fileEl(f) : h('span', { class: 'org-file waiting' }, safeThumb(f.thumb) ? h('img', { src: safeThumb(f.thumb), alt: '' }) : h('span', { class: 'org-file-ico', 'aria-hidden': 'true', html: ICON.file }), h('span', { class: 'org-file-words' }, h('span', { class: 'org-file-name' }, f.name), h('span', { class: 'org-file-note muted small' }, f.note || bytesText(f.size))))))) : null,
      notes.filter(Boolean).length ? h('p', { class: 'org-msg-note muted small' }, notes.filter(Boolean).join(' · ')) : null,
      o.problem ? h('p', { class: 'org-msg-problem small', role: 'alert' }, o.problem) : null,
      o.buttons ? h('div', { class: 'org-actions' }, o.buttons) : null);
    const acts = compact ? [] : actionsOf(m, { ...o, text: gone ? '' : text });
    const label = `${who}, ${when}. ${gone ? 'Message deleted' : text || ''}${!gone && fl.length ? ' ' + plural(fl.length, 'file', 'files') + '.' : ''}${o.wait ? ' ' + o.wait : ''}`;
    const more = acts.length ? h('button', { class: 'icon-btn org-msg-more', type: 'button', 'aria-label': 'Actions for this message', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-fk': 'org-more-' + m.id, onclick: e => openMenu(e.currentTarget, acts) }, h('span', { 'aria-hidden': 'true' }, '⋯')) : null;
    const item = h('div', { class: 'org-msg' + (mine ? ' mine' : '') + (gone ? ' gone' : '') + (o.wait ? ' pending' : '') + (o.problem ? ' failed' : ''), role: 'listitem', tabindex: '-1', 'aria-label': label, 'data-id': m.id, 'data-seq': String(m.seq || 0), 'data-fk': 'org-msg-' + m.id },
      h('div', { class: 'org-msg-head' }, h('span', { class: 'org-msg-who' }, who), h('span', { class: 'org-msg-time muted small' }, when)),
      h('div', { class: 'org-msg-row' }, body, more ? h('div', { class: 'org-msg-tools' }, more) : null));
    if (more) hold(item, 550, () => openMenu(more, acts));          // a long press opens the same menu as the button (§19)
    return item;
  }
  // The outbox's refusals of this room, in the order they were written (the same order sync.room() gives the messages).
  const refusedItems = () => outbox.list(T).filter(i => i.kind === 'msg' && i.room === room && i.error);
  const waitWords = () => (online() ? 'Sending…' : 'Waiting for a connection');
  function jobEl(j) {
    const done = j.items.filter(i => i.state === 'done').length, total = j.items.length, now = j.items.find(i => i.state === 'up' || i.state === 'prep');
    const part = now && now.n ? ' · ' + Math.round(100 * (now.sent || 0) / now.n) + '%' : '';
    const wait = j.state === 'wait' ? (online() ? 'Waiting to send ' + plural(total, 'file', 'files') : 'Waiting for a connection to send ' + plural(total, 'file', 'files') + '. Keep Vdex open: a file that has not started is not kept if it closes.')
      : j.state === 'run' ? (now && now.state === 'prep' ? (now.making ? 'Making a review copy of ' + now.name : 'Getting ' + now.name + ' ready') + (now.prog ? ' · ' + Math.round(100 * now.prog) + '%' : '') : 'Sending file ' + Math.min(total, done + 1) + ' of ' + total + part)
        : j.state === 'other' ? 'Sending in another Vdex window' : '';
    const buttons = j.state === 'other' ? null : j.state === 'err' ? [h('button', { class: 'btn ghost small', type: 'button', onclick: () => runJob(j) }, 'Try again'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => discardJob(j) }, 'Discard')]
      : j.state === 'lost' ? [h('button', { class: 'btn ghost small', type: 'button', onclick: () => { j.goWithout = true; runJob(j); } }, 'Send without'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => discardJob(j) }, 'Discard')]
        : [h('button', { class: 'btn ghost small', type: 'button', onclick: () => discardJob(j) }, 'Stop and discard')];
    return msgEl({ id: 'job-' + j.id, seq: 0, mid: T.me.mid, mine: true, at: j.at, text: j.text, mentions: j.mentions, files: j.items.map(i => ({ name: i.name, size: i.size, thumb: i.thumb, note: i.state === 'done' ? 'Sent' : i.state === 'lost' ? 'Not kept' : bytesText(i.size) })), pending: true }, { job: true, wait, problem: j.state === 'err' || j.state === 'lost' ? j.error : '', buttons });
  }

  /* ---- drawing ---- */
  // (not under a press: a message arriving must not take away the button being pressed, Try again or a message's menu)
  function render() { unpressed(drawNow); }
  function drawNow() {
    if (dead) return;
    if (menu) { stale = true; return; }
    // The keyboard's place is kept across a redraw: on the same message, or on its menu button.
    const act = list.contains(document.activeElement) ? document.activeElement : null, keeps = [];
    for (let el = act; el && el !== list; el = el.parentElement) if (el.dataset && el.dataset.fk) keeps.push(el.dataset.fk);   // the control itself, else its message
    const wasEnd = atEnd, wasTop = list.scrollTop;
    // (the page before was brought: the message at the top now is found again after the draw, at the same height)
    const keep = keepTop, listTop = keep ? list.getBoundingClientRect().top : 0, at = keep ? [...list.querySelectorAll('.org-msg')].find(x => x.getBoundingClientRect().bottom > listTop) : null;
    const anchor = at ? { id: at.dataset.id, off: at.getBoundingClientRect().top - listTop } : null;
    keepTop = null;
    const shut = shutWhy(), mayNot = !mayRead(room);
    list.replaceChildren();
    if (mayNot) { list.append(h('p', { class: 'org-chat-empty muted' }, NO_PAGE)); foot.replaceChildren(); drawn = true; return; }
    const sent = [...held.values()].sort((a, b) => a.seq - b.seq), ids = new Set(sent.map(m => m.id));
    const over = new Map(waiting.filter(p => ids.has(p.id)).map(p => [p.id, p]));    // an edit or a deletion that waits, shown where its message is
    // Why the server refused a message: the outbox's own list says (matched by the message where the engine tells which
    // item is whose, else by the order they were written in, which is the order both lists keep).
    const refused = refusedItems(), failed = waiting.filter(p => p.failed), byMsg = T._ && T._.byMsg;
    const itemOf = p => (byMsg && refused.find(i => i.id === byMsg.get(p.id))) || refused[failed.indexOf(p)] || null;
    // (a message whose file the server no longer has is never sent again: Try again is not offered, js/org/outbox.js retry)
    const problemOf = p => { const it = itemOf(p), why = it ? it.error : ''; return { problem: (p.gone ? 'Not deleted. ' : p.ver > 1 ? 'Your edit was not saved. ' : 'Not sent. ') + (why ? whyText(why, it.files || p.lost) : 'The server did not take it.'), buttons: it ? [why === 'file-gone' ? null : h('button', { class: 'btn ghost small', type: 'button', onclick: () => T.retry(it.id) }, 'Try again'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => T.discard(it.id) }, 'Discard')].filter(Boolean) : null }; };
    let rows = sent.map(m => { const p = over.get(m.id); return p ? { m, o: p.failed ? { ...problemOf(p), failed: true } : { wait: p.gone ? 'Deleting…' : 'Saving your edit…', text: p.gone ? m.text : p.text, going: true } } : { m, o: {} }; });
    const fresh = waiting.filter(p => !ids.has(p.id)).map(p => ({ m: p, o: p.failed ? { ...problemOf(p), failed: true } : { wait: waitWords() } }));
    const mine = [...jobs.values()].filter(j => j.room === room).sort((a, b) => a.at - b.at);
    if (compact) { const keep = Math.max(0, 3 - fresh.length - mine.length); rows = keep ? rows.slice(-keep) : []; }
    if (!compact && sent.length && !noMore && sent[0].seq > 1) list.append(h('button', { class: 'btn ghost small org-chat-older', type: 'button', onclick: older }, 'Show earlier messages'));
    if (!rows.length && !fresh.length && !mine.length) list.append(h('p', { class: 'org-chat-empty muted' }, room === ROOM_GENERAL ? 'No messages yet. Say something to your team.' : 'No messages about this booking yet.'));
    let day = 0, divided = false;
    for (const { m, o } of [...rows, ...fresh]) {
      if (!compact && dayKey(m.at) !== day) { day = dayKey(m.at); list.append(h('div', { class: 'org-chat-day', role: 'separator' }, h('span', null, dayLabel(m.at)))); }
      if (!compact && !divided && m.seq > 0 && mark0 !== null && m.seq > mark0 && !m.mine && !m.gone) { divided = true; list.append(h('div', { class: 'org-chat-new', role: 'separator' }, h('span', null, 'New messages'))); }
      list.append(msgEl(m, o));
    }
    for (const j of mine) list.append(jobEl(j));
    list.append(end);
    drawFoot(shut);                                                  // (before the scroll is put back: the composer takes room from the list)
    if (!drawn || wasEnd) list.scrollTop = list.scrollHeight; else list.scrollTop = wasTop;
    if (keep && drawn) {
      const again = !wasEnd && anchor && [...list.querySelectorAll('.org-msg')].find(x => x.dataset.id === anchor.id);
      if (again) list.scrollTop += again.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.off;
      const firstNow = list.querySelector('.org-msg'); if (keep.focus && firstNow && document.activeElement === list) firstNow.focus({ preventScroll: true });
    }
    if (act && act !== list) { const all = [...list.querySelectorAll('[data-fk]')]; (keeps.map(fk => all.find(x => x.dataset.fk === fk)).find(Boolean) || list).focus({ preventScroll: true }); }
    // New messages while the thread is open are said once, politely, however many came (§9.4, §19).
    const newest = top(), came = sent.filter(m => m.seq > (t.heard || newest) && !m.mine && !m.gone).length;
    if (drawn && came && !compact) { clearTimeout(t.sayTimer); t.say = (t.say || 0) + came; t.sayTimer = setTimeout(() => { announce(plural(t.say, 'new message', 'new messages') + ' in ' + title); t.say = 0; }, 900); }
    t.heard = newest; if (!compact) said.set(room, { ...(said.get(room) || {}), n: 0 });
    drawn = true;
    seen();
    if (opts.onDraw) opts.onDraw();
  }

  /* ---- the composer ---- */
  const input = h('textarea', { class: 'org-input', rows: '1', 'aria-label': 'Message to ' + title, placeholder: 'Message', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': 'org-mentions-' + id });
  const note = h('p', { class: 'org-composer-note small', role: 'status' });
  const mentionsEl = h('div', { class: 'org-mentions', id: 'org-mentions-' + id, role: 'listbox', 'aria-label': 'People in this chat', hidden: true });
  const trayEl = h('div', { class: 'org-tray', hidden: true });
  const editBar = h('div', { class: 'org-editing', hidden: true });
  const pick = h('input', { type: 'file', multiple: true, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  const shoot = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-hidden': 'true', tabindex: '-1' }); shoot.setAttribute('capture', 'environment');
  const sendBtn = h('button', { class: 'btn primary org-send', type: 'submit' }, 'Send');
  const attachBtn = h('button', { class: 'icon-btn org-attach', type: 'button', 'aria-label': 'Add photos or files', title: 'Add photos or files', onclick: () => pick.click() }, h('span', { class: 'org-ico', 'aria-hidden': 'true', html: ICON.clip }));
  const shootBtn = h('button', { class: 'icon-btn org-shoot', type: 'button', 'aria-label': 'Take a photo', title: 'Take a photo', onclick: () => shoot.click() }, h('span', { class: 'org-ico', 'aria-hidden': 'true', html: ICON.camera }));
  const form = h('form', { class: 'org-composer', novalidate: true }, editBar, trayEl, mentionsEl, h('div', { class: 'org-composer-row' }, attachBtn, shootBtn, input, sendBtn), note, pick, shoot);
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 160) + 'px'; };
  const say = (text, bad = false) => { note.textContent = text; note.classList.toggle('bad', !!bad); };
  function count() {
    const n = chars(input.value);
    if (n > LIMITS.messageText) say(`${n.toLocaleString()} of ${LIMITS.messageText.toLocaleString()} characters: too long to send as one message.`, true);
    else if (n > LIMITS.messageText * 0.9) say(`${n.toLocaleString()} of ${LIMITS.messageText.toLocaleString()} characters`);
    else if (note.dataset.kind !== 'files') say('');
    sendBtn.disabled = n > LIMITS.messageText;
  }
  let review = false;                                                  // this message's videos as review copies (B5c, §15.20)
  function drawTray() {
    trayEl.replaceChildren(); trayEl.hidden = !tray.length;
    if (!tray.length) return;
    for (const a of tray) trayEl.append(h('span', { class: 'org-chip' }, a.url ? h('img', { src: a.url, alt: '' }) : h('span', { class: 'org-ico', 'aria-hidden': 'true', html: isVideo(a.file) ? ICON.play : ICON.file }), h('span', { class: 'org-chip-name' }, a.file.name), h('span', { class: 'muted small' }, bytesText(a.file.size)),
      h('button', { class: 'icon-btn org-chip-x', type: 'button', 'aria-label': 'Remove ' + a.file.name, onclick: () => { if (a.url) URL.revokeObjectURL(a.url); tray = tray.filter(x => x !== a); drawTray(); input.focus(); } }, '✕')));
    trayEl.append(levelPick(level || T.smaller || 'standard', v => { level = v; }));   // this message's level: the team's unless changed (§9.6.1)
    const vids = tray.filter(a => isVideo(a.file)), forced = vids.filter(a => a.big).length;
    if (vids.length && canReview()) trayEl.append(reviewPick(review, forced === vids.length, v => { review = v; }, forced > 0));   // B5c (§15.20): its videos as filmed, or review copies (one over 200 MB only as a copy)
  }
  function addFiles(fl) {
    const got = [...(fl || [])].filter(f => f && f.size !== undefined); if (!got.length) return;
    if (editing) return say('Files can’t be added to a message that is already sent.', true);
    const copyable = f => f.size > LIMITS.fileBytes && isVideo(f) && canReview();   // B5c (§15.20): a video too large to go as filmed may go as a review copy
    const big = got.filter(f => f.size > LIMITS.fileBytes && !copyable(f)), empty = got.filter(f => !(f.size > 0)), fit = got.filter(f => f.size > 0 && (f.size <= LIMITS.fileBytes || copyable(f))), room0 = LIMITS.messageFiles - tray.length;
    for (const f of fit.slice(0, Math.max(0, room0))) tray.push({ file: f, url: isPhoto(f) && /^image\/(jpeg|png|webp|gif)$/i.test(f.type) ? URL.createObjectURL(f) : '', ...(copyable(f) ? { big: true } : {}) });
    const words = [];
    if (big.length) words.push((big.length === 1 ? big[0].name + ' is' : plural(big.length, 'file', 'files') + ' are') + ' larger than 200 MB, the most a file in chat can be.');
    const over = fit.filter(copyable); if (over.length) words.push((over.length === 1 ? over[0].name + ' is' : plural(over.length, 'video', 'videos') + ' are') + ' larger than 200 MB, so only a review copy can go.');   // B5c
    if (empty.length) words.push((empty.length === 1 ? empty[0].name + ' is' : plural(empty.length, 'file', 'files') + ' are') + ' empty.');
    if (fit.length > room0) words.push(`A message carries at most ${LIMITS.messageFiles} files: ${plural(fit.length - Math.max(0, room0), 'file was', 'files were')} left out.`);
    note.dataset.kind = words.length ? 'files' : ''; say(words.join(' '), words.length > 0);
    drawTray(); input.focus();
  }
  pick.addEventListener('change', () => { addFiles(pick.files); pick.value = ''; });
  shoot.addEventListener('change', () => { addFiles(shoot.files); shoot.value = ''; });

  // @mentions (§9.7): typing @ opens the people who can read this room; a choice puts the name in the text.
  let at = -1, shownPeople = [], active = 0;
  const closeMentions = () => { mentionsEl.hidden = true; mentionsEl.replaceChildren(); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); shownPeople = []; at = -1; };
  function drawMentions() {
    mentionsEl.replaceChildren(...shownPeople.map((m, i) => h('div', { class: 'org-mention-opt' + (i === active ? ' on' : ''), role: 'option', id: `org-mention-${id}-${i}`, 'aria-selected': i === active ? 'true' : 'false', onpointerdown: e => { e.preventDefault(); choose(i); } }, h('span', { class: 'org-mention-name' }, person(m.mid)), m.email && m.name ? h('span', { class: 'muted small' }, m.email) : null)));
    mentionsEl.hidden = false; input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-activedescendant', `org-mention-${id}-${active}`);
    const on = mentionsEl.children[active]; if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }
  function lookForMention() {
    const before = input.value.slice(0, input.selectionStart), m = /(^|\s)@([^\s@]{1,30} [^\s@]{0,30}|[^\s@]{0,30})$/.exec(before);   // a name may have one space in it
    if (!m) return closeMentions();
    const q = m[2].toLowerCase(), me = T.me.mid;
    shownPeople = readers(room).filter(p => p.mid !== me && (person(p.mid).toLowerCase().includes(q) || (p.email || '').toLowerCase().startsWith(q))).slice(0, 8);
    if (!shownPeople.length) return closeMentions();
    at = before.length - m[2].length - 1; active = Math.min(active, shownPeople.length - 1);
    drawMentions();
  }
  function choose(i) {
    const p = shownPeople[i]; if (!p || at < 0) return;
    const name = person(p.mid), caret = input.selectionStart, text = input.value;
    input.value = text.slice(0, at) + '@' + name + ' ' + text.slice(caret);
    const to = at + name.length + 2; input.setSelectionRange(to, to);
    if (!picks.some(x => x.mid === p.mid)) picks.push({ mid: p.mid, name });
    closeMentions(); grow(); count(); input.focus();
    announce(name + ' will be told about this message');
  }
  input.addEventListener('input', () => { grow(); note.dataset.kind = ''; count(); lookForMention(); if (!editing) drafts.set(room, input.value); });
  input.addEventListener('click', lookForMention);
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) closeMentions(); }, 120));
  input.addEventListener('paste', e => { const fl = e.clipboardData && e.clipboardData.files; if (fl && fl.length) { e.preventDefault(); addFiles(fl); } });
  input.addEventListener('keydown', e => {
    if (!mentionsEl.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : shownPeople.length - 1)) % shownPeople.length; return drawMentions(); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(active); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return closeMentions(); }
    }
    if (e.key === 'Escape' && editing) { e.preventDefault(); e.stopPropagation(); return stopEdit(); }
    // Enter sends where there is a keyboard; on a touch screen it starts a new line and Send sends. Shift+Enter is always a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (e.ctrlKey || e.metaKey || matchMedia('(hover: hover) and (pointer: fine)').matches)) { e.preventDefault(); send(); }
  });
  function startEdit(m) {
    editing = m; picks = (m.mentions || []).map(mid => ({ mid, name: person(mid), old: !m.text.includes('@' + person(mid)) }));   // (old: written under a name they had before, kept as it was)
    for (const a of tray) if (a.url) URL.revokeObjectURL(a.url); tray = []; drawTray();
    editBar.replaceChildren(h('span', null, m.mine ? 'Editing your message' : `Editing ${person(m.mid)}’s message`), h('button', { class: 'btn ghost small', type: 'button', onclick: stopEdit }, 'Cancel'));
    editBar.hidden = false; attachBtn.hidden = shootBtn.hidden = true; sendBtn.textContent = 'Save';
    input.value = m.text; grow(); count(); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  }
  function stopEdit() {
    editing = null; picks = []; editBar.hidden = true; editBar.replaceChildren(); attachBtn.hidden = false; shootBtn.hidden = false; sendBtn.textContent = 'Send';
    input.value = drafts.get(room) || ''; grow(); count(); input.focus();
  }
  function send() {
    if (!T) return;
    const shut = shutWhy(); if (shut) return say(shut, true);
    const text = input.value.replace(/\s+$/, '');
    if (chars(text) > LIMITS.messageText) return count();
    const ats = s => s.split('@').length, kept = editing && ats(text) >= ats(editing.text);   // (an @ taken out: whom it named cannot be told from an old name, so it names nobody)
    const mentions = [...new Set(picks.filter(p => (p.old && kept) || text.includes('@' + p.name)).map(p => p.mid))].slice(0, LIMITS.mentions);
    if (editing) {
      const m = editing;
      if (!text.trim() && !(m.files || []).length) return say('An empty message can’t be saved. Delete it instead.', true);
      if (text !== m.text) outbox.message(T, { room, id: m.id, text, mentions, files: m.files || [], ...(m.reply ? { reply: m.reply } : {}) }).catch(failedToQueue);
      stopEdit(); return;
    }
    if (!text.trim() && !tray.length) return;
    if (tray.length) {
      const j = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), room, text, mentions, level: level || T.smaller || 'standard', review: !!(canReview() && tray.some(a => isVideo(a.file)) && (review || tray.some(a => a.big))), at: Date.now(), items: tray.map(a => ({ file: a.file, name: String(a.file.name || 'file').slice(0, LIMITS.fileName), type: a.file.type || '', size: a.file.size, state: 'wait', ...(isVideo(a.file) && canReview() && (a.big || review) ? { review: true } : {}) })), state: 'wait', error: '', running: false };
      for (const a of tray) if (a.url) URL.revokeObjectURL(a.url);
      tray = []; level = ''; review = false; drawTray(); jobs.set(j.id, j); keepJob(j); runJob(j);
    } else outbox.message(T, { room, text, mentions }).catch(failedToQueue);
    input.value = ''; picks = []; drafts.delete(room); note.dataset.kind = ''; say(''); grow(); atEnd = true; closeMentions();
    if (tray.length === 0) render();
    input.focus();
  }
  form.addEventListener('submit', e => { e.preventDefault(); send(); });
  // In a read-only team the composer is replaced by one line that says why; reading and downloading still work (§9.9).
  let footState = null;
  function drawFoot(shut) {
    const full = !shut && T && !T.can('room') ? WHY['quota-text'] : '', why = (shut && closedLine()) || shut || full;
    if (footState === why) return; footState = why;
    if (why) foot.replaceChildren(h('p', { class: 'org-chat-shut', role: 'status' }, why + (shut ? ' You can still read messages and open files.' : '')));
    else { foot.replaceChildren(form); if (!input.value && drafts.get(room)) input.value = drafts.get(room); grow(); }
  }

  /* ---- keys, scrolling, dropping ---- */
  list.addEventListener('load', () => { if (atEnd && drawn) list.scrollTop = list.scrollHeight; }, true);   // a picture without a known shape took its room
  list.addEventListener('scroll', () => { atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40; if (list.scrollTop < 30 && drawn) older(); }, { passive: true });
  // Arrow keys move between messages; Home and End go to the first and the newest (§19).
  list.addEventListener('keydown', e => {
    if (menu || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || (e.target !== list && !e.target.classList.contains('org-msg'))) return;
    const all = [...list.querySelectorAll('.org-msg')]; if (!all.length) return;
    const now = all.indexOf(e.target), to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : now < 0 ? all.length - 1 : Math.max(0, Math.min(all.length - 1, now + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault(); all[to].focus(); all[to].scrollIntoView({ block: 'nearest' });
    if (to === 0 && e.key !== 'End') older();
  });
  if (!compact) {
    root.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); root.classList.add('dropping'); } });
    root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) root.classList.remove('dropping'); });
    root.addEventListener('drop', e => { root.classList.remove('dropping'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); if (!shutWhy()) addFiles(e.dataTransfer.files); } });
  }

  /* ---- life ---- */
  const teamOffs = [];
  function begin() {
    if (dead || !T) return;
    t.room = room; root.dataset.room = room;
    threads.add(t);
    const mine = d => d && (d.room === room || (Array.isArray(d.rooms) && d.rooms.includes(room)));
    const named = d => d && (d.rids || []).some(r => String(r).startsWith('dir:'));   // (somebody's name)
    teamOffs.push(T.on('change', d => { if (mine(d) || named(d) || (d && d.log)) refresh(); }), T.on('unread', d => { if (mine(d)) refresh(); }), T.on('sync', d => { if (mine(d)) refresh(); if (d && d.why === 'poll' && live.state() !== 'socket') fresh(room); }),
      T.on('refused', d => { if (mine(d)) refresh(); }), T.on('billing', () => { footState = null; render(); }), T.on('gone', () => { footState = null; render(); }), T.on('alert', () => { footState = null; render(); }),
      api.on('online', () => { render(); fresh(room); }), api.on('offline', () => render()));
    if (io) io.observe(end);
    if (ro && !compact) ro.observe(list);
    document.addEventListener('visibilitychange', onFront); window.addEventListener('focus', onFront);
    if (mayRead(room)) { if (!compact) live.watch(room); refresh(); fresh(room); } else render();
  }
  t.destroy = () => {
    if (dead) return; dead = true;
    threads.delete(t); closeMenu(); clearTimeout(softTimer); clearTimeout(t.sayTimer);
    for (const off of teamOffs.splice(0)) { try { off(); } catch { /* gone */ } }
    if (io) io.disconnect();
    if (ro) ro.disconnect();
    document.removeEventListener('visibilitychange', onFront); window.removeEventListener('focus', onFront);
    for (const a of tray) if (a.url) URL.revokeObjectURL(a.url);
    if (!compact && ![...threads].some(x => !x.compact)) live.watch(null);
    root.remove();
  };
  t.compact = compact; t.focus = () => { if (!foot.contains(form)) list.focus(); else input.focus(); };
  el.append(root);
  css().then(async () => {
    if (!room && opts && opts.booking !== undefined) room = await roomOfIdSlow(typeof opts.booking === 'object' ? opts.booking.id : opts.booking).catch(() => '');
    if (!room) { list.replaceChildren(h('p', { class: 'org-chat-empty muted' }, T && !T.can('bookings') ? NO_PAGE : 'This chat opens once the booking has been saved to your team.')); return; }
    begin();
  });
  return t;
}

/* ------------------------------------------------- what the shell calls ------------------------------------------------- */
// start(): once the team is open. Loads the styles, takes up what a reload interrupted, and from then on says a
// mention ("Sam mentioned you in Harbour Brewing") and, politely and once, how many new messages a room has.
export async function start() {
  helpers();
  const team = space.current();
  if (team === T && T) return css();
  for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
  for (const t of [...threads]) t.destroy();
  for (const j of jobs.values()) { if (j.ctl) j.ctl.abort(); if (j.waitCtl) j.waitCtl.abort(); if (j.free) j.free(); }
  jobs.clear(); drafts.clear(); said.clear(); sure.clear();
  T = team;
  if (!T) return;
  const timers = new Map();
  offs.push(T.on('unread', d => {
    if (!d || !d.room || !mayRead(d.room)) return;
    const open = [...threads].some(t => t.room === d.room && !t.compact), was = said.get(d.room) || { n: 0, at: '' };
    // A mention: found on the device (the server cannot see one), said once for the message that carries it.
    if (d.mention && !open) sync.room(T, d.room).then(list => { const m = [...list].reverse().find(x => !x.mine && !x.gone && !x.pending && (x.mentions || []).includes(T.me.mid)); const cur = said.get(d.room) || was; if (m && cur.at !== m.id) { said.set(d.room, { ...cur, at: m.id }); toast(`${person(m.mid)} mentioned you in ${titleOf(d.room, bookingOfRoom(d.room))}`); } }).catch(() => {});
    if (open || !(d.n > was.n)) { if (d.n < was.n) said.set(d.room, { ...was, n: d.n }); return; }
    clearTimeout(timers.get(d.room));
    timers.set(d.room, setTimeout(() => { const now = unread(d.room).n, last = said.get(d.room) || { n: 0 }; if (now > last.n) { said.set(d.room, { ...last, n: now }); announce(plural(now, 'new message', 'new messages') + ' in ' + titleOf(d.room, bookingOfRoom(d.room))); } }, 1500));
  }), T.on('gone', () => { for (const j of jobs.values()) if (j.ctl) j.ctl.abort(); }), api.on('online', wakeJobs), () => { for (const tm of timers.values()) clearTimeout(tm); });
  const beat = setInterval(wakeJobs, 30e3); offs.push(() => clearInterval(beat));
  await css();
  await loadJobs();
}
// slot(el, { room | booking, title, compact }) → destroy(): a thread mounted in an element.
export function slot(el, opts = {}) { const t = mount(el, opts); return () => t.destroy(); }
// open({ room | booking, title }): the thread in a sheet. → { close }
export function open(opts = {}) {
  const { title } = resolve(opts), host = h('div', { class: 'org-chat-host' });
  let t = null;
  const s = sheet(title, host, { onClose: () => { if (t) t.destroy(); } });
  s.el.classList.add('org-chat-sheet');
  t = mount(host, { ...opts, compact: false });
  // The keyboard starts in the composer, unless the person is already somewhere in the thread by then.
  setTimeout(() => { if (t && s.el.isConnected && !host.contains(document.activeElement)) t.focus(); }, 60);
  return { close: s.close };
}
// card(el) → destroy(): the Team page's General chat card: the latest lines, a composer, and the way into the thread.
export function card(el) {
  const count = h('span', { class: 'pill org-unread', hidden: true });
  const openBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: () => open({ room: ROOM_GENERAL }) }, 'Open chat');
  const body = h('div', { class: 'org-chat-card-body' });
  const box = h('section', { class: 'card org-chat-card', 'aria-label': 'General chat' }, h('div', { class: 'card-row wraps' }, h('div', null, h('h2', null, 'General'), h('p', { class: 'muted small org-chat-card-sub' }, 'Everyone in your team')), h('div', { class: 'org-chat-card-tools' }, count, openBtn)), body);
  const draw = () => { const u = unread(ROOM_GENERAL); count.hidden = !u.n; count.textContent = u.n ? (u.mention ? '@ ' : '') + plural(u.n, 'new message', 'new messages') : ''; openBtn.setAttribute('aria-label', u.n ? 'Open chat, ' + plural(u.n, 'unread message', 'unread messages') + (u.mention ? ', you were mentioned' : '') : 'Open chat'); };
  el.append(box);
  const t = mount(body, { room: ROOM_GENERAL, compact: true, onDraw: () => draw() });
  const off = T ? T.on('unread', d => { if (d && d.room === ROOM_GENERAL) draw(); }) : () => {};
  draw();
  return () => { off(); t.destroy(); box.remove(); };
}
