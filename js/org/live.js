// Vdex for Organisations: the live connection, and the polling that stands in for it (docs/organisations-design.md
// §9.8, §25.12). Two timers that do not know each other:
//   the poll timer   runs from the moment a team is connected, and is stopped by one thing only: a socket that is up
//                    and has been greeted (`hello`). While Vdex is in front it pulls every 60 s, or every 15 s while
//                    a chat is on screen; while Vdex is hidden, every 5 minutes. A reconnect that fails never touches it
//   the reconnect    a dropped socket is tried again by itself after 1 s, doubling to 60 s, with jitter; after 3
//                    failures in a row only every 10 minutes
// The socket needs a ticket: 30 seconds, one use, given only to a signed-in device (SEC-05). Its address is the
// page's own host, so the same code works behind the desktop app's local server.
// A frame is believed for nothing a signature would have to say: `bye` with `removed` or `ended` only makes this
// device pull, and it then believes its own verified log (§7.6). Everything a device sends goes over HTTPS, but `mark`.
import { FRAMES, PING, PONG, TIMES, route } from './proto.js';
import { pull } from './sync.js';

const listeners = new Map();
const emit = (name, data) => { for (const fn of [...(listeners.get(name) || [])]) { try { fn(data); } catch (e) { console.warn('org:', e); } } };
// on(frame, fn) → off(). frame: a key of FRAMES, or 'state' (fn hears 'socket' | 'poll' | 'off').
export function on(name, fn) { if (name !== 'state' && !Object.prototype.hasOwnProperty.call(FRAMES, name)) throw new Error('no such frame: ' + name); if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); }

let team = null, ws = null, up = false, fails = 0, chat = null, stopped = true, said = 'off';
let pollTimer = 0, retryTimer = 0, helloTimer = 0, pingTimer = 0, pongAt = 0, gen = 0;
// state() → 'socket': a socket is up and greeted. 'poll': connected to a team and polling. 'off': not connected.
export const state = () => (stopped || !team ? 'off' : up ? 'socket' : 'poll');
const tell = () => { const s = state(); if (s !== said) { said = s; emit('state', s); } };
// Whether it is worth asking: the browser says there is a network. (That the server could not be reached a moment ago
// is no reason not to ask again: asking is how this device learns it is back.)
const wired = () => typeof navigator === 'undefined' || navigator.onLine !== false;
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const doPull = why => { const t = team; if (!t || stopped) return; pull(t, { why }).catch(e => { if (!e || e.name !== 'ApiError') console.error('org:', e); }); }; // (a refusal or no connection: the next pull will do)

/* ----------------------------------------------------- polling ----------------------------------------------------- */
const pollEvery = () => (hidden() ? 5 * TIMES.pollMs : chat ? TIMES.pollChatMs : TIMES.pollMs);
function poll() {
  clearTimeout(pollTimer); pollTimer = 0;
  if (stopped || up) return;                                      // stopped only by a greeted socket (and by close())
  pollTimer = setTimeout(() => { pollTimer = 0; if (stopped || up) return; if (wired()) doPull('poll'); poll(); }, pollEvery());
}

/* ---------------------------------------------------- the socket ---------------------------------------------------- */
function drop(sock, retry) {
  if (ws !== sock) return;
  ws = null; clearTimeout(helloTimer); clearInterval(pingTimer);
  try { sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null; sock.close(); } catch { /* gone */ }
  const was = up; up = false;
  if (stopped) return;
  if (was) fails = 0; else fails++;
  tell(); if (!pollTimer) poll();                                 // polling carries on at once; a poll that is already waiting keeps its time
  if (retry) again();
}
function again() {
  clearTimeout(retryTimer);
  if (stopped) return;
  const ms = fails >= TIMES.socketGiveUpAfter ? TIMES.socketRetryMs : Math.min(TIMES.reconnectMaxMs, TIMES.reconnectMinMs * 2 ** fails) * (0.75 + Math.random() / 2);
  retryTimer = setTimeout(open, ms);
}
async function open() {
  clearTimeout(retryTimer); retryTimer = 0;
  if (stopped || ws || !team) return;
  const mine = gen, t = team; let sock;
  try {
    if (!wired()) throw new Error('offline');
    const k = (await t._.req('ticket', { quiet: true })).k;
    if (stopped || mine !== gen || ws) return;
    sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + route('live', { t: t.tid }) + '?k=' + encodeURIComponent(k));
  } catch { if (!stopped && mine === gen) { fails++; again(); } return; }
  ws = sock;
  helloTimer = setTimeout(() => drop(sock, true), TIMES.helloMs);  // counted as up only from `hello`
  sock.onopen = () => { try { sock.send(PING); } catch { /* closing */ } };  // (a socket that never spoke is sent nothing by the runtime)
  sock.onerror = () => {};
  sock.onclose = () => drop(sock, true);
  sock.onmessage = e => {
    if (ws !== sock || typeof e.data !== 'string') return;
    if (e.data === PONG) { pongAt = Date.now(); return; }
    let f; try { f = JSON.parse(e.data); } catch { return; }
    if (!f || typeof f.t !== 'string' || !Object.prototype.hasOwnProperty.call(FRAMES, f.t)) return;
    if (f.t === FRAMES.hello) {
      clearTimeout(helloTimer); up = true; fails = 0; pongAt = Date.now();
      clearTimeout(pollTimer); pollTimer = 0;
      clearInterval(pingTimer); pingTimer = setInterval(() => { if (Date.now() - pongAt > 2.5 * TIMES.pingMs) return drop(sock, true); try { sock.send(PING); } catch { drop(sock, true); } }, TIMES.pingMs);
      tell(); doPull('hello');
    } else if (f.t === FRAMES.sync) doPull('frame');
    else if (f.t === FRAMES.bye) {
      // replaced: another socket of this device took over, so this one stops and is not opened again by itself.
      // closed: teams are paused. removed, ended: only a reason to pull; the log decides (§7.6).
      const code = f.code;
      if (code === 'replaced') { drop(sock, false); }
      else { drop(sock, true); if (code === 'removed' || code === 'ended') doPull('bye'); }
    }
    emit(f.t, f);
  };
}

/* ---------------------------------------------------- the module ---------------------------------------------------- */
const onVisible = () => { if (stopped || !team) return; if (!hidden()) { doPull('front'); if (!ws && !up) { fails = Math.min(fails, TIMES.socketGiveUpAfter - 1); again(); } } poll(); };
const onOnline = () => { if (stopped || !team) return; doPull('online'); if (!ws) { clearTimeout(retryTimer); retryTimer = setTimeout(open, 200); } };
// connect(team): starts polling and tries the socket. Called when a team opens and at the unlock.
export function connect(t) {
  if (team === t && !stopped) return;
  close();
  team = t; stopped = false; fails = 0; gen++;
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  if (typeof addEventListener === 'function') addEventListener('online', onOnline);
  tell(); poll(); doPull('open'); open();
}
// close(): the socket and both timers stop. Called at the lock, when the team is left, and when this device is out.
export function close() {
  stopped = true; gen++;
  clearTimeout(pollTimer); clearTimeout(retryTimer); clearTimeout(helloTimer); clearInterval(pingTimer); pollTimer = retryTimer = 0;
  if (ws) { const sock = ws; ws = null; try { sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null; sock.close(); } catch { /* gone */ } }
  up = false;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  if (typeof removeEventListener === 'function') removeEventListener('online', onOnline);
  tell(); team = null;
}
// watch(room | null): a chat is on screen (or no longer), so that polling, where it is polling, is every 15 s.
export function watch(room) { chat = room || null; if (!stopped && !up) poll(); }
// mark(room, seq) → true when the read mark went over the socket (the one thing a device sends there).
export function mark(room, seq) {
  if (!up || !ws) return false;
  try { ws.send(JSON.stringify({ t: FRAMES.mark, room, seq })); return true; } catch { return false; }
}
