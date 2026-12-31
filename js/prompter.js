// The teleprompter: Edit · Prompt · Controls over the page, a log's Prompter view that opens it, and a remote for a
// prompter shown elsewhere: on the device at the other end of the link (js/link.js), or in a window of its own on a
// second screen (prompter.html, over a BroadcastChannel). The stage itself, the script scrolling past the reading line,
// is js/prompter-stage.js; the Controls panel js/prompter-controls.js; Edit js/prompter-edit.js. Takes are the log's
// (js/pages/tcnotes.js): whichever device presses Roll and Cut logs them, with the camera's timecode, and the link
// keeps the log the same on both. Loaded on first use, from a log's Prompter view, from a line of its script (Prompt
// from here), from the logs page's 📜 Prompter, and by a linked device asking to show the prompter.
import { h, sheet, toast, announce, covered, settleApp } from './util.js';
import { icon } from './icons.js';
import { byId, subscribe } from './store.js';
import * as store from './store.js';
import * as link from './link.js';
import { haptic } from './a11y.js';
import { P, ACTIONS, PRESETS, analyse, wordsIn, clock, quote, makeStage, setSetting, reload } from './prompter-stage.js';
import { nowTc, fmt, quoteOf, startTake, endTake, rateTake, openTake, markLine, editLine, openImport } from './pages/tcnotes.js';
import { voiceSupported, voiceAgreed, agreeVoice, VOICE_NOTE, listen, voiceTrouble } from './prompter-voice.js';
import { controlsPanel, lineMenuBody, SHORTCUTS, keyName } from './prompter-controls.js';
import { editView, cleanLines, scriptText } from './prompter-edit.js';
export { analyse } from './prompter-stage.js';

const focusOf = log => (log && log.prompt && log.prompt.focus) || '';
const paraOf = (logId, id) => { const l = byId('logs', logId); return (l && l.script && l.script.paras.find(p => p.id === id)) || null; };
const lastLine = new Map(); // log id → the line its prompter was on, to open there again
// The import options (Script › Import options), for a script added from the prompter.
const clean = lines => cleanLines(lines, { stripMd: P.stripMd, joinWrap: P.joinWrap });

// Voice, turned on with 🎙 or V (js/prompter-voice.js): the first time on a device, a word about where the sound goes,
// and on only if the person says so. then() once agreed.
function askVoice(then) {
  const { close } = sheet('Voice-follow', h('div', { class: 'stack' },
    h('p', null, VOICE_NOTE.split('🎙').flatMap((t, i) => [i > 0 && h('span', { role: 'img', 'aria-label': 'the microphone button' }, icon('mic')), t])),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { agreeVoice(); close(); then(); } }, icon('mic'), ' Turn on voice-follow'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Not now'))));
}
// Listening while voice is on and the stage runs (never while it stands still): for follow my speech, and for voice
// commands where they are on. aim(id, frac) moves it; command(name) is a voice command; fail(message) when it cannot.
function earFor(getLines, aim, fail, command = () => {}) {
  let ear = null, key = '';
  const want = s => !!(P.voice && P.useVoice && voiceSupported() && s && s.playing);
  return {
    check(s) {
      const k = `${P.follow}|${P.voiceCmds}|${P.wake}|${P.lang}`;
      if (ear && k !== key) { ear.stop(); ear = null; }
      if (want(s) && !ear) { key = k; ear = listen({ lines: getLines(), from: s.line, lang: P.lang, follow: P.follow, commands: P.voiceCmds, wake: P.wake, onCommand: command, onAim: (id, f) => { if (P.follow) aim(id, f); }, onStatus: st => { if (st.error) { ear = null; fail(voiceTrouble(st.error)); } } }); }
      else if (!want(s) && ear) { ear.stop(); ear = null; }
    },
    listening: () => !!ear,
    stop() { if (ear) { ear.stop(); ear = null; } },
  };
}

/* ------------------------------ the log's view ------------------------------ */
// The Prompter view of a log: the script, how much is read and how long it takes, where to show it, and the takes.
// Everything about the screen is in the prompter's own Controls.
export function prompterPane(log) {
  reload(); // a second screen's window may have changed them
  const sc = log.script;
  if (!sc || !sc.paras || !sc.paras.length) {
    return h('div', { class: 'empty pr-pane' },
      h('p', null, 'The prompter reads a script full screen to the talent, at the speed they speak, and logs each take you roll. Add the script first.'),
      h('button', { class: 'btn primary', onclick: () => openImport(log, null, { view: 'prompter', clean }) }, icon('file'), ' Add script'));
  }
  const w = wordsIn(sc, focusOf(log));
  const peer = link.link.status === 'connected' ? link.link.peer?.name || 'the linked device' : '';
  const computer = !matchMedia('(pointer: coarse)').matches; // a mouse: a computer, which can give the prompter a window of its own
  const takes = log.notes.filter(n => n.kind === 'roll').sort((a, b) => (b.take || 0) - (a.take || 0) || String(b.at).localeCompare(String(a.at)));
  return h('div', { class: 'pr-pane stack' },
    h('div', { class: 'card pr-launch' },
      h('div', null, h('strong', null, sc.name || 'Script'), h('div', { class: 'muted small pr-sum' }, `${sc.paras.length} lines · ${w} words to read · about ${clock((w / P.wpm) * 60)} at ${P.wpm} words a minute`)),
      h('button', { class: 'btn primary pr-open', type: 'button', onclick: () => openPrompter(log.id) }, icon('prompter'), ' Open the prompter'),
      h('p', { class: 'small muted' }, 'Edit the script, prompt, and set the screen up under Controls: speed, text, looks, the reading line, pedals and voice.'),
      (peer || computer) && h('div', { class: 'pr-elsewhere' },
        peer && h('button', { class: 'btn ghost pr-on-peer', type: 'button', onclick: () => promptOnPeer(log.id) }, icon('link'), ` Prompt on ${peer}`),
        computer && h('button', { class: 'btn ghost pr-on-window', type: 'button', onclick: () => promptInWindow(log.id) }, icon('screen'), ' Second screen'),
        h('p', { class: 'small muted' }, [peer && `Prompt on ${peer} shows the prompter there and makes this device its remote.`, computer && 'Second screen opens it in a window of its own, for the monitor in a rig, and makes this window its remote.'].filter(Boolean).join(' '))),
      !log.sync && h('p', { class: 'small muted' }, 'Not synced yet: takes are logged with the time of day. Sync this log to the camera and they carry its timecode.')),
    takes.length > 0 && h('div', { class: 'card pr-takes' }, h('h3', null, `Takes (${takes.length})`),
      h('ol', { class: 'pr-take-list' }, takes.slice(0, 40).map(n => takeRow(log, n)))));
}
const rateButtons = (logId, n) => h('span', { class: 'pr-rates' },
  h('button', { class: 'btn small ' + (n.rate === 'good' ? 'on good' : 'ghost'), type: 'button', 'aria-pressed': n.rate === 'good', onclick: () => rateTake(logId, n.id, n.rate === 'good' ? null : 'good') }, icon('star'), ' Good'),
  h('button', { class: 'btn small ' + (n.rate === 'ng' ? 'on ng' : 'ghost'), type: 'button', 'aria-pressed': n.rate === 'ng', onclick: () => rateTake(logId, n.id, n.rate === 'ng' ? null : 'ng') }, icon('close'), ' No good'));
const takeRow = (log, n) => h('li', { class: 'pr-take' },
  h('span', { class: 'tc-mono pr-take-tc' }, n.frames == null ? 'unsynced' : fmt(n.frames, log)),
  h('span', { class: 'grow' }, h('b', null, `Take ${n.take || ''}`), n.dur ? ` · ${n.dur}` : ' · rolling', n.quote && h('span', { class: 'muted' }, ` · from “${n.quote}”`)),
  rateButtons(log.id, n));


// A take from whichever line the stage is on: Roll starts one (a pickup when it starts below the first line read) and
// tells the stage to count down and run from that line; Cut stops the stage and ends the take. lines: the stage's
// lines (analyse), at: the index of its current line. Returns the take Cut ended, for its rating.
function rollOrCut(logId, lines, at, drive) {
  if (openTake(logId)) { drive('pause'); return { cut: endTake(logId) }; }
  let k = -1; for (let j = Math.max(0, at); j < lines.length; j++) if (lines[j].role === 'say') { k = j; break; }
  const first = lines.findIndex(a => a.role === 'say');
  const pickup = k > first && k >= 0 ? { para: lines[k].id, quote: quoteOf(paraOf(logId, lines[k].id) || { text: lines[k].text }) } : {};
  startTake(logId, pickup);
  drive('go', { from: k >= 0 ? lines[k].id : null });
  return { rolled: true };
}
// What the Play button and the speed say as it runs.
const playMark = s => { const on = !!s && (s.playing || s.counting); return [icon(on ? 'pause' : 'play'), on ? ' Pause' : ' Play']; };
const speedMark = s => (s.follow ? [icon('mic'), ' voice'] : [`${s.wpm} wpm`]);
// ⚑: the line being read, marked with the timecode (and the take, if one is rolling).
function flagLine(logId, lines, at) {
  let k = at; for (let j = Math.max(0, at); j < lines.length; j++) if (lines[j].role === 'say') { k = j; break; }
  if (!lines[k]) return '';
  const t = openTake(logId);
  markLine(logId, lines[k].id, t ? `⚑ Take ${t.take}` : '⚑');
  return lines[k].text;
}
// The rating after Cut, in box: ★ Good, ✕ No good, or Later.
function ratingBox(box, logId, n) {
  const rate = v => { rateTake(logId, n.id, v); haptic(15); announce(v === 'good' ? `Take ${n.take}: good` : `Take ${n.take}: no good`); box.hidden = true; };
  box.replaceChildren(
    h('span', { class: 'pr-rate-title' }, `Take ${n.take}${n.dur ? ' · ' + n.dur : ''}`),
    h('button', { class: 'btn pr-good', type: 'button', onclick: () => rate('good') }, icon('star'), ' Good'),
    h('button', { class: 'btn pr-ng', type: 'button', onclick: () => rate('ng') }, icon('close'), ' No good'),
    h('button', { class: 'btn pr-later', type: 'button', onclick: () => { box.hidden = true; } }, 'Later'));
  box.hidden = false;
  return rate;
}
// Keeps Tab inside an overlay (a dialog of its own, like a sheet).
function trapTab(e, root) {
  const items = [...root.querySelectorAll('button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null && !el.closest('[inert], [hidden]') && !el.closest('details:not([open]) > .twirl-body')); if (!items.length) return;
  const i = items.indexOf(document.activeElement); e.preventDefault();
  items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
}
// A button tapped or clicked hands the focus back to the overlay, so that a clicker's Space or Enter plays and pauses
// rather than pressing that button again (one reached with Tab keeps it). After a sheet it opened, too.
function giveBackFocus(root) {
  const back = () => { if (root.isConnected && !document.querySelector('.sheet-back, .tour')) root.focus({ preventScroll: true }); };
  root.addEventListener('click', e => { if (e.detail > 0 && e.target.closest && e.target.closest('button')) setTimeout(back, 0); });
  return back;
}
// A key for an overlay, unless something is over it (a sheet, a walkthrough, the lock), it is a button's own press, or it
// is typed into a box (Find a line): there only Escape is the overlay's.
const typing = e => !!(e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]'));
// AltGr (Ctrl+Alt on Windows) and Option type { } [ ] on many keyboards: a symbol typed with them is still the key.
const symbol = e => !e.metaKey && typeof e.key === 'string' && e.key.length === 1 && !/[\p{L}\p{N}\s]/u.test(e.key);
const keyFor = (e, root) => root.isConnected && !covered() && !document.querySelector('.sheet-back, .tour') && !(e.metaKey || ((e.ctrlKey || e.altKey) && !symbol(e))) && !((e.key === ' ' || e.key === 'Enter') && e.target && e.target.closest && e.target.closest('button, summary')) && !(typing(e) && e.key !== 'Escape');

/* ------------------------------- the prompter ------------------------------- */
// Free during the trial, then with a licence. linksAllowed() is that same rule, and a page still running the build from
// before the prompter (whose licence check does not know it yet) has it too, so the trial opens it there as well.
const mayPrompt = () => store.linksAllowed() || store.requirePaid('prompter');
let OPEN = null; // the prompter on screen: { logId, cmd, close }
// A page still running an older version can fetch this prompter after an update, with the older styles.css: it would
// show unstyled. It says so, and reloads (asking first if something is typed), as the update bar does.
const stylesReady = () => { const t = h('div', { class: 'pr-modes', style: 'position:absolute;visibility:hidden' }); document.body.append(t); const ok = /flex/.test(getComputedStyle(t).display); /* placed absolutely, inline-flex reads as flex */ t.remove(); return ok; };
function askReload() {
  const { close } = sheet('Vdex was updated', h('div', { class: 'stack' },
    h('p', null, 'The prompter has changed in this version. Reload Vdex to use it: nothing you have saved is lost.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); import('./update.js').then(m => m.reloadNow()); } }, icon('refresh'), ' Reload now'), h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Later'))));
}
export const prompterOpen = () => !!OPEN;
export function openPrompter(logId, { from = null, controls = true } = {}) {
  if (OPEN) return;
  const log = byId('logs', logId);
  if (!log || !log.script || !log.script.paras || !log.script.paras.length) return;
  if (!mayPrompt()) return; // free during the trial, then with a licence
  if (!stylesReady()) { askReload(); return; }
  OPEN = run(logId, from || lastLine.get(logId) || null, controls);
}
export function closePrompter() { if (OPEN) OPEN.close(); }

function run(logId, from, controls = true) {
  const opener = document.activeElement;
  let hudTimer = 0, hintTimer = 0, liveTimer = 0, was = null, rate = null, moved = null, scriptAt = null, mode = 'prompt', editor = null, learning = null, pads = null;
  const stage = makeStage({ onState: s => onState(s), onHold: id => lineMenu(id), onLine: what => (what === 'menu' ? readingLineMenu() : tell('The reading line is locked: tap a pointer to unlock it')) });

  /* the top bar: Edit · Prompt · Controls, what there is to read and how long, the camera's timecode, help, full screen */
  const title = h('strong', { class: 'pr-name' });
  const state = h('span', { class: 'pr-state muted' });
  const stat = h('span', { class: 'pr-stat' });
  const tc = h('span', { class: 'tc-mono pr-tc' });
  const editBtn = h('button', { class: 'pr-mode pr-mode-edit', type: 'button', 'aria-pressed': 'false', onclick: () => setMode('edit') }, icon('edit'), ' Edit');
  const promptBtn = h('button', { class: 'pr-mode pr-mode-prompt on', type: 'button', 'aria-pressed': 'true', onclick: () => setMode('prompt') }, icon('play'), ' Prompt');
  const gear = h('button', { class: 'pr-mode pr-settings', type: 'button', 'aria-label': 'Prompter controls', 'aria-expanded': 'false', title: 'Controls', onclick: () => showPanel(!panel.classList.contains('open')) }, icon('menu'), ' Controls');
  const top = h('div', { class: 'pr-hud pr-top' },
    h('button', { class: 'icon-btn pr-close', type: 'button', 'aria-label': 'Close the prompter', onclick: () => close() }, icon('close')),
    h('div', { class: 'pr-modes', role: 'group', 'aria-label': 'Edit, prompt or controls' }, editBtn, promptBtn, gear),
    h('div', { class: 'pr-title' }, title, state, stat),
    tc,
    h('button', { class: 'icon-btn pr-help', type: 'button', 'aria-label': 'Shortcuts and help', title: 'Shortcuts & help', onclick: () => help() }, icon('help')),
    h('button', { class: 'icon-btn pr-full', type: 'button', 'aria-label': 'Full screen', title: 'Full screen (Shift F)', onclick: () => act('full') }, icon('full')));
  /* the floating bar: take, play, speed, size, mark, voice, outline, mirror, edit */
  const rollBtn = h('button', { class: 'btn pr-roll', type: 'button', onclick: () => act('roll') });
  const playBtn = h('button', { class: 'btn primary pr-play', type: 'button', onclick: () => act('toggle') });
  const wpm = h('span', { class: 'pr-wpm' });
  const wpmRange = h('input', { type: 'range', class: 'pr-wpm-range', min: 60, max: 300, step: 1, 'aria-label': 'Speed in words a minute', oninput: e => { setSetting('wpm', Number(e.target.value)); drawHud(); }, onchange: () => refocus() });
  const voiceBtn = voiceSupported() && h('button', { class: 'btn pr-voice', type: 'button', 'aria-label': 'Voice', title: 'Voice: follow the talent’s speech, and voice commands (V)', onclick: () => act('voice') }, icon('mic'));
  const mirrorBtn = h('button', { class: 'btn pr-mirror-btn', type: 'button', 'aria-label': 'Mirror', title: 'Mirror (M)', onclick: () => act('mirror') }, icon('mirror'));
  const bottom = h('div', { class: 'pr-hud pr-bottom' },
    h('div', { class: 'pr-bar-row' }, rollBtn,
      h('button', { class: 'btn pr-prev', type: 'button', 'aria-label': 'Back a paragraph', onclick: () => act('step', -1) }, icon('up')),
      playBtn,
      h('button', { class: 'btn pr-next', type: 'button', 'aria-label': 'On a paragraph', onclick: () => act('step', 1) }, icon('down')),
      h('button', { class: 'btn pr-flag', type: 'button', 'aria-label': 'Mark the line being read', title: 'Mark this line with the timecode (F)', onclick: () => act('flag') }, icon('flag')),
      voiceBtn),
    h('div', { class: 'pr-bar-row' },
      h('div', { class: 'pr-speed', role: 'group', 'aria-label': 'Speed' },
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Slower', onclick: () => act('slower') }, icon('minus')), wpm, wpmRange,
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Faster', onclick: () => act('faster') }, icon('plus'))),
      h('div', { class: 'pr-size', role: 'group', 'aria-label': 'Text size' },
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Smaller text', onclick: () => act('size', -1) }, 'A−'),
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Bigger text', onclick: () => act('size', 1) }, 'A+')),
      h('button', { class: 'btn pr-outline-btn', type: 'button', 'aria-label': 'Outline', title: 'Outline (0)', onclick: () => act('outline') }, icon('list')),
      mirrorBtn,
      h('button', { class: 'btn pr-edit-btn', type: 'button', 'aria-label': 'Edit the script', title: 'Edit (E)', onclick: () => setMode('edit') }, icon('edit'))));
  // While it runs with the buttons away: the speed in a corner, still in reach of a finger, so a phone or a tablet
  // changes it without stopping (a tap anywhere else still pauses). Faint until it is used; not there with voice-follow.
  const liveWpm = h('span', { class: 'pr-live-val' });
  const nudgeSpeed = d => { act(d > 0 ? 'faster' : 'slower'); live.classList.add('used'); clearTimeout(liveTimer); liveTimer = setTimeout(() => live.classList.remove('used'), 1500); };
  const live = h('div', { class: 'pr-live', role: 'group', 'aria-label': 'Speed while it runs' },
    h('button', { class: 'pr-live-btn', type: 'button', 'aria-label': 'Slower', onclick: () => nudgeSpeed(-1) }, icon('minus')), liveWpm,
    h('button', { class: 'pr-live-btn', type: 'button', 'aria-label': 'Faster', onclick: () => nudgeSpeed(1) }, icon('plus')));
  const rateBox = h('div', { class: 'pr-ratebox', hidden: true, role: 'group', 'aria-label': 'Rate the take' });
  const hint = h('div', { class: 'pr-hint', role: 'status' });
  const editWrap = h('div', { class: 'pr-editwrap', hidden: true });
  // Voice: follow my speech while it runs, and voice commands after the wake word, while listening is on.
  const ear = earFor(() => stage.lines(), (id, frac) => stage.cmd('aim', { id, frac }), msg => { setSetting('voice', false); stage.cmd('follow', false); drawHud(); tell(msg); }, cmd => {
    const map = { next: ['step', 1], prev: ['step', -1], chapterNext: ['chapter', 1], chapterPrev: ['chapter', -1], home: ['home'], pause: ['pause'], faster: ['faster'], slower: ['slower'], bigger: ['size', 1], smaller: ['size', -1], mirror: ['mirror'] }[cmd];
    if (map) { act(...map); tell(`Heard: ${cmd.replace(/([A-Z])/g, ' $1').toLowerCase()}`); }
  });
  function setVoice(on) {
    if (on && !voiceAgreed()) { stage.cmd('pause'); askVoice(() => setVoice(true)); return; }
    setSetting('voice', on); stage.cmd('follow', on && P.follow); ear.check(stage.state()); drawHud(); if (panel.classList.contains('open')) prefs.redraw(); setTimeout(() => refocus(), 0);
    tell(on ? (P.follow ? 'Listening: the script follows the talent as they read' : 'Listening for voice commands') : 'Voice off: the script runs at its speed');
  }
  // The controls, sliding out over the prompter: open while it is set up (the stage behind shows each change as it
  // is made), away as soon as it prompts (Play, Roll, the countdown), and back with ☰ Controls. Escape puts them away too.
  const prefs = controlsPanel(logId, k => { stage.refresh(); if (['follow', 'voiceCmds', 'wake', 'lang', 'useVoice'].includes(k)) { stage.cmd('follow', !!(P.voice && P.follow && P.useVoice)); ear.check(stage.state()); } if (k === 'usePedal') pedals(); chrome(); drawHud(); }, {
    act: (n, a) => act(n, a), local: true,
    goto: id => { stage.cmd('goto', id); lastLine.set(logId, id); if (mode !== 'prompt') setMode('prompt'); },
    hint: 'Each change shows on the script behind. Play or Roll puts these away; Controls brings them back.' });
  const panel = h('aside', { class: 'pr-panel', 'aria-label': 'Prompter controls', inert: true },
    h('div', { class: 'pr-panel-head' }, h('h2', null, 'Controls'), h('button', { class: 'icon-btn pr-panel-close', type: 'button', 'aria-label': 'Hide the controls', onclick: () => showPanel(false) }, icon('close'))),
    prefs);
  const root = h('div', { class: 'prompter', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Teleprompter', 'data-state': 'paused', 'data-mode': 'prompt', tabindex: '-1' }, stage.el, editWrap, panel, top, bottom, live, rateBox, hint);
  // The look of the bars and the controls (Look › Appearance), and whether the floating bar is there (Control methods).
  function chrome() {
    root.style.setProperty('--pr-accent', P.accent);
    root.dataset.theme = P.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : P.theme;
    root.classList.toggle('no-bar', !P.useBar);
    if (voiceBtn) voiceBtn.hidden = !P.useVoice;
    mirrorBtn.setAttribute('aria-pressed', String(!!P.mirror)); mirrorBtn.classList.toggle('on', !!P.mirror);
  }
  // On an upright phone the drawer would cover the reading line, so while it is out the stage is lifted into the strip
  // above it, with the reading line as far down that strip as it is down the whole screen: the text size, the spacing
  // and the reading line itself all show as they are changed. (`translate` adds to the stage's mirror and upside down.)
  const upright = matchMedia('(orientation: portrait)');
  function fitStage() {
    let lift = 0;
    if (panel.classList.contains('open') && upright.matches && mode === 'prompt') {
      const m = stage.el.querySelector('.pr-marker'), H = stage.el.clientHeight, row = m.offsetHeight;
      const y = stage.el.classList.contains('flip') ? H - m.offsetTop - row : m.offsetTop; // the reading line, where it shows
      const a = top.offsetHeight, b = H - bottom.offsetHeight, to = panel.offsetTop; // the screen between the bars; the drawer's top, once out
      const f = Math.max(0, Math.min(1, (y - a) / Math.max(1, b - a - row)));
      lift = Math.min(0, Math.round(a + f * Math.max(0, to - a - row) - y));
    }
    stage.el.style.translate = lift ? `0 ${lift}px` : '';
  }
  const bars = () => { root.style.setProperty('--pr-top', top.offsetHeight + 'px'); root.style.setProperty('--pr-bot', '0px'); }; // the floating bar steps aside while the controls are out
  function showPanel(open) {
    if (open === panel.classList.contains('open')) return;
    if (open) { const s = stage.state(); if (s.playing || s.counting) stage.cmd('pause'); bars(); prefs.redraw(); showHud(); }
    panel.classList.toggle('open', open); panel.inert = !open; gear.setAttribute('aria-expanded', String(open)); gear.classList.toggle('on', open);
    fitStage();
    if (!open && panel.contains(document.activeElement)) root.focus({ preventScroll: true });
  }
  // Edit and Prompt: the script as text to change, or on the stage. Leaving Edit saves what was typed.
  function setMode(m) {
    if (m === mode) return;
    if (m === 'edit') {
      stage.cmd('pause');
      if (!editor) { editor = editView(logId, { onPrompt: () => setMode('prompt'), onImport: () => act('import') }); editWrap.replaceChildren(editor); } else editor.reload();
      mode = 'edit'; editWrap.hidden = false; showPanel(false);
      setTimeout(() => editor.toLine(stage.lines()[Math.max(0, stage.current())]?.id), 0);
    } else {
      if (editor) editor.flush();
      mode = 'prompt'; editWrap.hidden = true; root.focus({ preventScroll: true });
    }
    root.dataset.mode = mode; bars();
    editBtn.classList.toggle('on', mode === 'edit'); editBtn.setAttribute('aria-pressed', String(mode === 'edit'));
    promptBtn.classList.toggle('on', mode === 'prompt'); promptBtn.setAttribute('aria-pressed', String(mode === 'prompt'));
  }
  // Pedals and gamepads: listened for while pedals are on, or while a key is being learnt.
  function pedals() {
    const want = !!(P.usePedal || learning) && 'getGamepads' in navigator;
    if (want && !pads) pads = gamepads(code => { if (learning) { learnt(code); return; } if (!P.usePedal || !keyFor({ key: '' }, root)) return; const c = taught(code); if (c) act(...c); });
    else if (!want && pads) { pads.stop(); pads = null; }
  }
  const actionName = a => (ACTIONS.find(x => x[0] === a) || [, a])[1];
  // Learn: until a key or button is pressed, or Escape, the hint stays and the action's row says so.
  function learn(a) {
    learning = a; root.dataset.learning = a; pedals(); prefs.redraw();
    hint.textContent = `Press the key, pedal or gamepad button for ${actionName(a).toLowerCase()}… (Esc: cancel)`; hint.classList.add('shown'); clearTimeout(hintTimer);
  }
  function stopLearning(msg) { learning = null; delete root.dataset.learning; pedals(); prefs.redraw(); tell(msg); }
  // A code taught to one action is taken from any other, so a pedal does one thing.
  const learnt = code => {
    const a = learning, keys = Object.fromEntries(Object.entries(P.keys || {}).filter(([x, c]) => c !== code && x !== a));
    setSetting('keys', { ...keys, [a]: code });
    if (!P.usePedal) setSetting('usePedal', true);
    stopLearning(`${actionName(a)}: ${keyName(code)}`);
  };
  // The outline: chapters, headings and the paragraphs read aloud, with the one being read lit; a tap goes there.
  function outline() {
    stage.cmd('pause');
    const A = stage.lines(), cur = stage.current();
    const items = A.map((a, i) => ({ a, i })).filter(({ a }) => a.chapter || a.role === 'head' || a.role === 'say');
    const lit = items.reduce((k, x) => (x.i <= cur ? x.i : k), items.length ? items[0].i : -1); // where it is: the item at or above the line being read
    const { close: done } = sheet('Outline', h('div', { class: 'pr-outline' }, items.length ? items.map(({ a, i }) => h('button', { type: 'button', class: `pr-outline-item ${a.chapter ? 'is-chapter' : a.role === 'head' ? 'is-head' : ''}${i === lit ? ' now' : ''}`, onclick: () => { done(); stage.cmd('goto', a.id); lastLine.set(logId, a.id); } }, (a.chapter ? '§ ' : '') + quote(a.text))) : h('p', { class: 'muted' }, 'Nothing to read yet.')));
    setTimeout(() => document.querySelector('.pr-outline .now')?.scrollIntoView({ block: 'center' }), 50);
  }
  // Shortcuts & help: the keys, and the walkthrough.
  function help() {
    stage.cmd('pause');
    const { close: done } = sheet('Shortcuts & help', h('div', { class: 'stack' },
      h('dl', { class: 'pr-keylist' }, SHORTCUTS.flatMap(([k, d]) => [h('dt', null, k.split(' ').map(x => h('kbd', null, x))), h('dd', null, d)])),
      h('p', { class: 'small muted' }, 'A pedal, clicker or gamepad can be taught any of these under Controls › Pedal / remote keys.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { done(); import('./tutorials.js').then(m => m.openTutorial('tcprompt')); } }, 'Take the tour'))));
  }
  const toggleFull = () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); else document.documentElement.requestFullscreen?.().catch(() => tell('This browser would not go full screen.')); };

  // What a button, a key, a pedal, a voice command or a remote asks: the stage's own commands go to it; takes, marks,
  // Edit and the rest are done here.
  function act(name, arg) {
    if (name === 'roll') { const r = rollOrCut(logId, stage.lines(), stage.current(), (c, a) => stage.cmd(c, a)); if (r.cut) rate = ratingBox(rateBox, logId, r.cut); else rateBox.hidden = true; drawHud(); return; }
    if (name === 'flag') { const t = flagLine(logId, stage.lines(), stage.current()); if (t) tell(`Marked: “${quote(t)}”`); return; }
    if (name === 'good' || name === 'ng') { if (rate && !rateBox.hidden) rate(name); return; }
    if (name === 'voice') { if (voiceSupported() && P.useVoice) setVoice(!P.voice); return; }
    if (name === 'close') return mode === 'edit' ? setMode('prompt') : close();
    if (name === 'full') return toggleFull();
    if (name === 'edit') return setMode('edit');
    if (name === 'outline') return outline();
    if (name === 'help') return help();
    if (name === 'tour') { stage.cmd('pause'); import('./tutorials.js').then(m => m.openTutorial('tcprompt')); return; }
    if (name === 'learn') { if (arg) learn(arg); else if (learning) stopLearning('Not learnt'); return; }
    if (name === 'learning') return learning;
    if ((name === 'follow' && arg) || name === 'aim') { if (!P.useVoice) return; } // a remote's voice-follow: only where voice is allowed here (Control methods)
    if (name === 'padStatus') return pads ? pads.status() : '';
    if (name === 'import') { const l = byId('logs', logId); if (l) openImport(l, null, { view: 'prompter', clean }); return; }
    if (name === 'paste' || name === 'clear') { setMode('edit'); setTimeout(() => editor[name](), 0); return; }
    if (name === 'save') { (editor || editView(logId)).save(); return; }
    if (name === 'chapterAdd') { const id = stage.lines()[Math.max(0, stage.current())]?.id; setMode('edit'); setTimeout(() => editor.toLine(id, true), 0); return; }
    if (name === 'mirror') { stage.cmd('mirror'); chrome(); if (panel.classList.contains('open')) prefs.redraw(); return; }
    if (name === 'takesView') return takesView();
    if (name === 'remoteView') return remoteView();
    if (name === 'home') { stage.cmd('home'); return; }
    stage.cmd(name, arg);
  }
  // Essentials › Takes & timecode: the camera's timecode as this device follows it, Roll or Cut, and the takes so far.
  function takesView() {
    const l = byId('logs', logId); if (!l) return [];
    const t = openTake(logId), takes = l.notes.filter(n => n.kind === 'roll').sort((a, b) => (b.take || 0) - (a.take || 0)).slice(0, 5);
    return [h('p', { class: 'small' }, l.sync ? `Synced to the camera: takes and marks carry its timecode (${nowTc(l)} now).` : 'Not synced: takes are logged with the time of day. Sync the log to the camera in TC Notes and they carry its timecode.'),
      h('button', { type: 'button', class: 'btn ' + (t ? 'pr-ctl-cut' : 'pr-ctl-roll'), onclick: () => { act('roll'); prefs.redraw(); } }, icon(t ? 'stop' : 'roll'), t ? ` Cut take ${t.take}` : ' Roll a take'),
      takes.length ? h('ol', { class: 'pr-take-list' }, takes.map(n => takeRow(l, n))) : h('p', { class: 'small muted' }, 'No takes yet.')];
  }
  // Controls › Phone remote & second screen: another device, or a window on another monitor, shows the prompter and
  // this one becomes its remote.
  function remoteView() {
    const peer = link.link.status === 'connected' ? link.link.peer?.name || 'the linked device' : '';
    return [h('p', { class: 'small muted' }, 'Show the prompter on another screen and drive it from here: takes and marks are logged on this device, with the timecode.'),
      peer ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); promptOnPeer(logId); } }, icon('link'), ` Prompt on ${peer}`) : h('p', { class: 'small muted' }, 'No device linked. In TC Notes, Link device joins a phone or tablet to this one.'),
      !matchMedia('(pointer: coarse)').matches && h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); promptInWindow(logId); } }, icon('screen'), ' Second screen'),
      !P.useRemote && h('p', { class: 'small warn' }, 'Phone remote is off under Control methods, so a remote’s buttons are not obeyed here.')];
  }
  function onState(s) {
    ear.check(s);
    if (s.playing || s.counting) { showPanel(false); if (mode === 'edit') setMode('prompt'); } // prompting: the controls get out of the way
    else if (panel.classList.contains('open')) { if (was && (was.wpm !== s.wpm || was.size !== s.size)) prefs.redraw(); fitStage(); } // measured again: a setting, a turn of the phone
    root.dataset.state = s.counting ? 'count' : s.playing ? 'running' : 'paused';
    const on = s.playing || s.counting, wasOn = !!(was && (was.playing || was.counting));
    if (on && !wasOn) { root.classList.add('cursor-off'); moved = null; hudSoon(); } // the pointer goes as it starts
    if (!on) root.classList.remove('cursor-off');
    if (s.playing && !(was && was.playing)) hudSoon();
    if (!s.playing && (!was || was.playing)) showHud();
    if (was && was.playing && !s.playing && s.end) tell('The end of the script');
    if (s.line) lastLine.set(logId, s.line);
    was = s; drawHud(s);
    if (link.link.status === 'connected') link.send({ t: 'pr-state', log: logId, s: { ...s, prefs: { ...P } } }); // a remote at the other end follows it
  }
  function drawHud(s = stage.state()) {
    const l = byId('logs', logId); if (!l) return;
    const t = openTake(logId);
    rollBtn.replaceChildren(icon(t ? 'stop' : 'roll'), t ? ' Cut' : ' Roll'); rollBtn.classList.toggle('cut', !!t); rollBtn.setAttribute('aria-label', t ? `Cut take ${t.take}` : 'Roll: start a take');
    playBtn.replaceChildren(...playMark(s));
    state.textContent = t ? ` · take ${t.take} rolling` : l.take ? ` · ${l.take} take${l.take === 1 ? '' : 's'}` : '';
    stage.setRec(!!t);
    wpm.replaceChildren(...speedMark(s)); wpmRange.value = String(s.wpm);
    liveWpm.textContent = `${s.wpm} wpm`; root.classList.toggle('following', !!s.follow);
    if (voiceBtn) { voiceBtn.setAttribute('aria-pressed', String(!!P.voice)); voiceBtn.classList.toggle('on', !!P.voice); }
    if (ear.listening()) state.textContent += ' · listening';
    title.textContent = l.script ? l.script.name || l.title : l.title;
    const w = l.script ? wordsIn(l.script, focusOf(l)) : 0;
    stat.textContent = `${w} words · ${clock((w / Math.max(1, s.wpm)) * 60)} at ${s.wpm} wpm`;
  }
  const tick = () => { const l = byId('logs', logId); tc.textContent = l && l.sync ? nowTc(l) : 'no timecode'; };
  const tell = msg => { hint.textContent = msg; hint.classList.add('shown'); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('shown'), 2600); };
  // While it runs the buttons step away after 2 seconds, and the mouse pointer as soon as it starts (the countdown too).
  // A real move of the mouse brings both back; a nudge (a knock on the desk, a hand on the trackpad) does not, and nor
  // does scrolling. A tap or a click brings the buttons back, except on the speed in the corner, which works without.
  const running = () => { const s = stage.state(); return s.playing || s.counting; };
  const showHud = () => { root.classList.remove('hud-off', 'cursor-off'); moved = null; clearTimeout(hudTimer); hudSoon(); };
  const hudSoon = () => { clearTimeout(hudTimer); if (running()) hudTimer = setTimeout(() => { if (!running()) return; root.classList.add('cursor-off'); if (stage.state().playing) root.classList.add('hud-off'); moved = null; }, 2000); };
  root.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    if (!root.classList.contains('cursor-off') && !root.classList.contains('hud-off')) { hudSoon(); return; } // still in sight: in sight for longer
    const t = performance.now();
    if (!moved || t - moved.t > 600) { moved = { x: e.clientX, y: e.clientY, t }; return; }
    if (Math.hypot(e.clientX - moved.x, e.clientY - moved.y) > 10) showHud();
  });
  root.addEventListener('pointerdown', e => { if (!e.target.closest('.pr-live')) showHud(); });
  root.addEventListener('focusin', e => { if (e.target !== root && !e.target.closest('.pr-live')) showHud(); }); // a button reached with Tab shows them all (the speed in the corner works without them)
  const refocus = giveBackFocus(root);
  // The reading line's own menu (a pointer tapped or held, or the line right-clicked): the highlight bar, the pointer,
  // its colour and strength, the lock, and Reset. Opening it pauses, as a line's menu does; each change shows at once.
  function readingLineMenu() {
    stage.cmd('pause');
    const body = h('div', { class: 'stack pr-line-menu' });
    const change = (k, v) => { setSetting(k, v); haptic(); stage.refresh(); draw(); if (panel.classList.contains('open')) prefs.redraw(); };
    const draw = () => body.replaceChildren(h('p', { class: 'small muted' }, P.lineLock ? 'Locked: unlock it to drag it again.' : 'Drag a pointer up or down to move it; the script stays where it is. More under Controls › Essentials › Mirror & guide.'), ...lineMenuBody(change));
    draw();
    sheet('The reading line', body);
  }
  function lineMenu(id) {
    stage.cmd('pause');
    const a = stage.lines().find(x => x.id === id); if (!a) return;
    const { close: done } = sheet('This line', h('div', { class: 'stack' },
      h('p', null, `“${quote(a.text)}”`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => { done(); stage.cmd('goto', id); tell('The next take starts here'); } }, icon('play'), ' Start from here'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { done(); const t = openTake(logId); markLine(logId, id, t ? `⚑ Take ${t.take}` : '⚑'); } }, icon('flag'), ' Mark it'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { done(); editLine(logId, id); } }, icon('edit'), ' Edit line'))));
  }

  /* keys: a clicker sends Page Down and Page Up (and B or . for its blank-screen button), a pedal what it is taught */
  const onKey = e => {
    if (learning && root.isConnected && !document.querySelector('.sheet-back, .tour')) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { stopLearning('Not learnt'); return; }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      learnt(e.code || e.key); return;
    }
    if (!keyFor(e, root)) return;
    if (e.key === 'Tab') { showHud(); trapTab(e, root); return; }
    if (e.key === 'Escape' && panel.classList.contains('open')) { e.preventDefault(); e.stopPropagation(); showPanel(false); return; } // the controls first, then the prompter
    if (promptKey(e, act)) { e.preventDefault(); e.stopPropagation(); }
  };
  const onResize = () => bars();
  addEventListener('resize', onResize);

  /* the screen stays on, and the page goes full screen where it can (the whole page, so sheets still show over it) */
  let wake = null, ownFull = false;
  const keepAwake = async () => { try { if (!wake && 'wakeLock' in navigator && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { wake = null; } };
  const onVisible = () => { if (document.visibilityState === 'visible') { keepAwake(); pedals(); } else { stage.cmd('pause'); if (editor) editor.flush(true); if (pads) { pads.stop(); pads = null; } } };
  const onHide = () => { if (editor) editor.flush(true); }; // the page going away (a reload, the tab closed): what was typed is saved

  /* changes to the log from here, from the script, or from a linked device; a script replaced starts at its top */
  const unsub = subscribe(() => {
    const l = byId('logs', logId);
    if (!l || !l.script || !l.script.paras || (!l.script.paras.length && mode !== 'edit')) { if (!l || !l.script) close(); return; }
    const fresh = scriptAt !== null && l.script.imported !== scriptAt; scriptAt = l.script.imported;
    stage.update({ script: l.script, focus: focusOf(l) });
    if (fresh) { stage.cmd('home'); if (editor && mode === 'edit') editor.reload(); prefs.redraw(); tell(`Script loaded: ${l.script.name || 'the script'}`); }
    else if (panel.classList.contains('open') && !(document.activeElement && document.activeElement.matches('input, select, textarea'))) prefs.redraw();
    drawHud();
  });
  const iv = setInterval(tick, 250);

  function close() {
    if (!root.isConnected) return;
    if (editor && mode === 'edit') editor.flush();
    stage.cmd('pause');
    // A take rolled here in free run ends with the prompter. In record run the camera may still be rolling, so a take
    // there stays open for the log's own Cut.
    const l = byId('logs', logId); if (l && l.open && !(l.mode === 'record' && l.sync)) endTake(logId);
    clearInterval(iv); clearTimeout(hudTimer); clearTimeout(hintTimer); clearTimeout(liveTimer); ear.stop(); stage.destroy(); unsub(); if (pads) pads.stop();
    window.removeEventListener('keydown', onKey, true); document.removeEventListener('visibilitychange', onVisible); removeEventListener('resize', onResize); removeEventListener('pagehide', onHide); if (editor) editor.done();
    try { wake?.release(); } catch { /* gone already */ }
    if (ownFull && document.fullscreenElement === document.documentElement) document.exitFullscreen?.().catch(() => {});
    root.remove(); OPEN = null; settleApp();
    if (link.link.status === 'connected') link.send({ t: 'pr-closed', log: logId });
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  window.logiMenu?.close(); window.logiSearch?.close();
  document.body.append(root); settleApp(); chrome();
  window.addEventListener('keydown', onKey, true); document.addEventListener('visibilitychange', onVisible); addEventListener('pagehide', onHide);
  if (document.fullscreenEnabled && !document.fullscreenElement && document.documentElement.requestFullscreen) { ownFull = true; document.documentElement.requestFullscreen().catch(() => { ownFull = false; }); }
  keepAwake();
  const log = byId('logs', logId);
  stage.load({ script: log.script, focus: focusOf(log), from }); scriptAt = log.script.imported;
  stage.attach();
  if (P.voice && P.useVoice && voiceSupported() && voiceAgreed()) stage.cmd('follow', P.follow); // left on last time on this device
  pedals();
  drawHud(); tick();
  root.focus({ preventScroll: true }); // the dialog itself: Space then plays, and no button wears a focus ring
  if (controls) showPanel(true); // set it up first; it slides away when it prompts (and says how, at its top)
  else tell('Tap the text or Play to start · hold a line to start from it, mark it or edit it');
  return { logId, cmd: (c, a) => (P.useRemote ? act(c, a) : undefined), close };
}

/* ------------------------------- the remote ------------------------------- */
// A command for the screen at the other end. One running an older Vdex (its state's settings carry no wpmStep) knows
// wpm with a step and set, but not faster, slower, a preset or mirror as commands, nor chapters or a target time:
// those become what it knows, or nothing. Returns [cmd, arg], or null.
export function peerCommand(c, a, prefs) {
  if (prefs && !('wpmStep' in prefs)) {
    if (c === 'faster' || c === 'slower') return ['wpm', c === 'faster' ? 5 : -5];
    if (c === 'preset') return PRESETS[a - 1] ? ['set', { key: 'wpm', value: PRESETS[a - 1] }] : null;
    if (c === 'mirror') return ['set', { key: 'mirror', value: !prefs.mirror }];
    if (c === 'chapter' || c === 'target') return null;
  }
  return [c, a];
}
// A remote for a prompter shown elsewhere. port: { kind ('link' or 'window'), name (where it is), send(cmd, arg),
// closeScreen(), done() }. It hears the stage's state through state(s), and keys pressed in the second screen's
// window through key(k). Takes and marks are done here, on this device's copy of the log.
let REMOTE = null;
function openRemote(logId, port) {
  if (REMOTE) REMOTE.close(true);
  let s = null, rate = null, hudLines = [], items = [];
  const log = () => byId('logs', logId);
  const send = (c, a) => { const x = peerCommand(c, a, s && s.prefs); if (x) port.send(...x); };
  // Voice-follow there only where that screen allows voice (Control methods): an older one has no such switch.
  const theirVoice = () => !(s && s.prefs && s.prefs.useVoice === false);
  const lines = () => { const l = log(); return l && l.script ? analyse(l.script, focusOf(l), (s && s.prefs && s.prefs.dirs) || P.dirs) : []; };
  const at = () => { const a = hudLines; return s && s.line ? Math.max(0, a.findIndex(x => x.id === s.line)) : 0; };
  const status = h('div', { class: 'pr-rstatus', role: 'status' }, `Waiting for the prompter on ${port.name}…`);
  const tc = h('span', { class: 'tc-mono pr-tc' });
  const rollBtn = h('button', { class: 'btn pr-roll', type: 'button', onclick: () => act('roll') }, icon('roll'), ' Roll');
  const playBtn = h('button', { class: 'btn primary pr-play', type: 'button', onclick: () => act('toggle') }, icon('play'), ' Play');
  const wpm = h('span', { class: 'pr-wpm' }, `${P.wpm} wpm`);
  const list = h('ol', { class: 'pr-rlist', 'aria-label': 'The script: tap a line to go to it' });
  // 🎙 on the remote: this device's microphone listens, and the stage at the other end follows.
  const voiceBtn = voiceSupported() && h('button', { class: 'btn pr-voice', type: 'button', 'aria-label': 'Voice-follow, listening on this device', onclick: () => act('voice') }, icon('mic'));
  const ear = earFor(() => hudLines, (id, frac) => port.send('aim', { id, frac }), msg => { setSetting('voice', false); port.send('follow', false); status.textContent = msg; draw(); });
  function setVoice(on) {
    if (on && !voiceAgreed()) { askVoice(() => setVoice(true)); return; }
    setSetting('voice', on); send('follow', on && theirVoice()); ear.check(s); draw(); setTimeout(() => refocus(), 0);
  }
  const rateBox = h('div', { class: 'pr-ratebox', hidden: true, role: 'group', 'aria-label': 'Rate the take' });
  const root = h('div', { class: 'prompter pr-remote', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Prompter remote', tabindex: '-1' },
    h('div', { class: 'pr-hud pr-top' },
      h('button', { class: 'icon-btn pr-close', type: 'button', 'aria-label': 'Close the remote', onclick: () => close() }, icon('close')),
      h('div', { class: 'pr-title' }, h('strong', null, 'Remote'), h('span', { class: 'muted' }, ` · ${port.name}`)),
      tc,
      h('button', { class: 'icon-btn pr-help', type: 'button', 'aria-label': 'Tutorial for the remote', title: 'Tutorial', onclick: () => import('./tutorials.js').then(m => m.openTutorial('tcremote')) }, icon('help')),
      h('button', { class: 'icon-btn pr-settings', type: 'button', 'aria-label': `Controls of the prompter on ${port.name}`, title: 'Its controls', onclick: () => {
        sheet(`Controls on ${port.name}`, controlsPanel(logId, () => {}, {
          local: false,
          get: () => ({ ...P, ...(s && s.prefs) }),
          set: (k, v) => { port.send('set', { key: k, value: v }); if (s) s.prefs = { ...(s.prefs || {}), [k]: v }; },
          goto: id => port.send('goto', id), // Chapters and Find a line move the other screen
          act: (n, a) => act(n, a) }));
      } }, icon('settings'))),
    status,
    h('div', { class: 'pr-rpad' },
      rollBtn, playBtn,
      h('button', { class: 'btn pr-prev', type: 'button', 'aria-label': 'Back a line', onclick: () => act('step', -1) }, icon('up')),
      h('button', { class: 'btn pr-next', type: 'button', 'aria-label': 'On a line', onclick: () => act('step', 1) }, icon('down')),
      h('button', { class: 'btn pr-flag', type: 'button', 'aria-label': 'Mark the line being read', onclick: () => act('flag') }, icon('flag')),
      voiceBtn,
      h('div', { class: 'pr-speed', role: 'group', 'aria-label': 'Speed' }, h('button', { class: 'btn', type: 'button', 'aria-label': 'Slower', onclick: () => act('slower') }, icon('minus')), wpm, h('button', { class: 'btn', type: 'button', 'aria-label': 'Faster', onclick: () => act('faster') }, icon('plus'))),
      h('div', { class: 'pr-size', role: 'group', 'aria-label': 'Text size' }, h('button', { class: 'btn', type: 'button', 'aria-label': 'Smaller text', onclick: () => act('size', -1) }, 'A−'), h('button', { class: 'btn', type: 'button', 'aria-label': 'Bigger text', onclick: () => act('size', 1) }, 'A+'))),
    list, rateBox);
  const drawList = () => {
    hudLines = lines();
    items = hudLines.map(a => h('li', { class: `pr-ritem r-${a.role}`, 'data-id': a.id }, h('button', { type: 'button', onclick: () => port.send('goto', a.id) }, a.role === 'cue' ? a.speaker || a.text : a.text)));
    list.replaceChildren(...items);
    mark();
  };
  const mark = () => { items.forEach(li => li.classList.toggle('now', !!s && li.dataset.id === s.line)); const now = list.querySelector('.now'); if (now && s && s.playing) now.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  let key = '';
  const keyOf = () => { const l = log(); return l && l.script ? `${l.script.rev || l.script.imported}|${l.script.paras.length}|${focusOf(l)}|${s && s.prefs ? s.prefs.dirs : ''}` : ''; };
  function draw() {
    const l = log(); if (!l) return close();
    const t = openTake(logId);
    rollBtn.replaceChildren(icon(t ? 'stop' : 'roll'), t ? ' Cut' : ' Roll'); rollBtn.classList.toggle('cut', !!t);
    playBtn.replaceChildren(...playMark(s));
    if (s) { wpm.replaceChildren(...speedMark(s)); status.textContent = [t ? `REC take ${t.take}` : '', s.counting ? 'counting down' : s.playing ? 'running' : 'paused', ear.listening() ? 'listening here' : '', `${clock(s.left)} left`].filter(Boolean).join(' · '); }
    if (voiceBtn) { voiceBtn.setAttribute('aria-pressed', String(!!P.voice)); voiceBtn.classList.toggle('on', !!P.voice); }
    if (keyOf() !== key) { key = keyOf(); drawList(); } else mark();
  }
  function act(name, arg) {
    if (name === 'roll') { const r = rollOrCut(logId, hudLines, at(), (c, a) => send(c, a)); if (r.cut) rate = ratingBox(rateBox, logId, r.cut); else rateBox.hidden = true; draw(); return; }
    if (name === 'flag') { flagLine(logId, hudLines, at()); return; }
    if (name === 'good' || name === 'ng') { if (rate && !rateBox.hidden) rate(name); return; }
    if (name === 'voice') { if (voiceSupported()) setVoice(!P.voice); return; }
    if (name === 'close') return close();
    if (name === 'import') { const l = log(); if (l) openImport(l, null, { view: 'prompter', clean }); return; }
    if (name === 'takesView' || name === 'remoteView' || name === 'padStatus') return name === 'padStatus' ? '' : [];
    if (['full', 'edit', 'outline', 'help', 'tour', 'learn', 'learning', 'paste', 'clear', 'save', 'chapterAdd'].includes(name)) return; // this screen's own
    send(name, arg);
  }
  const onKey = e => {
    if (!keyFor(e, root)) return;
    if (e.key === 'Tab') { trapTab(e, root); return; }
    if (promptKey(e, act)) { e.preventDefault(); e.stopPropagation(); }
  };
  const refocus = giveBackFocus(root);
  const unsub = subscribe(() => draw());
  const iv = setInterval(() => { const l = log(); tc.textContent = l && l.sync ? nowTc(l) : 'no timecode'; }, 250);
  // keep: closing because another remote takes over leaves the screen to it.
  function close(keep) {
    if (!root.isConnected) return;
    clearInterval(iv); unsub(); ear.stop(); window.removeEventListener('keydown', onKey, true);
    // A take rolled from here in free run ends with the remote (and the prompter it closes), as it does with the
    // prompter over the page; in record run the camera may still be rolling, so it stays open for the log's own Cut.
    // A remote that another one takes over (keep) leaves it to that one.
    if (!keep) { const l = log(); if (l && l.open && !(l.mode === 'record' && l.sync)) endTake(logId); }
    if (!keep) port.closeScreen();
    port.done && port.done();
    root.remove(); REMOTE = null; settleApp();
  }
  window.logiMenu?.close(); window.logiSearch?.close();
  document.body.append(root); settleApp();
  window.addEventListener('keydown', onKey, true);
  draw(); root.focus({ preventScroll: true });
  REMOTE = { logId, port, close, state: st => { s = st; if (s.line) lastLine.set(logId, s.line); if (P.voice && voiceSupported() && voiceAgreed() && !s.follow && theirVoice()) send('follow', true); ear.check(s); draw(); }, key: (k, code, shiftKey) => promptKey({ key: k, code, shiftKey }, act), lost: msg => { ear.stop(); status.textContent = msg; s = null; draw(); } };
  return REMOTE;
}

// 🔗 Prompt on the linked device: it opens the prompter on this log (asked over the link), and this device is its
// remote. The other device needs the log's script first; the link sends it with the log.
function promptOnPeer(logId) {
  if (link.link.status !== 'connected') { toast('Link the devices first: More, then Link device.'); return; }
  if (!mayPrompt()) return;
  link.send({ t: 'pr-open', log: logId, from: lastLine.get(logId) || null });
  openRemote(logId, { kind: 'link', name: link.link.peer?.name || 'the linked device', send: (cmd, arg) => link.send({ t: 'pr-cmd', log: logId, cmd, arg }), closeScreen: () => link.send({ t: 'pr-close', log: logId }) });
}
// Messages over the link, passed on by js/pages/tcnotes.js. On the device asked to show the prompter: open it, drive
// it, close it. On the remote: the stage's state, and the prompter closing at the other end.
export function fromLink(m) {
  if (m.t === 'pr-open') {
    if (OPEN && OPEN.logId !== m.log) OPEN.close();
    if (OPEN) return;
    // The log and its script may still be on their way over the link: wait a few seconds for them.
    const tryOpen = n => { const l = byId('logs', m.log); if (l && l.script && l.script.paras && l.script.paras.length) openPrompter(m.log, { from: m.from || null, controls: false }); else if (n < 25) setTimeout(() => tryOpen(n + 1), 200); else link.send({ t: 'pr-closed', log: m.log, why: 'no script' }); };
    tryOpen(0);
  } else if (m.t === 'pr-cmd') { if (OPEN && OPEN.logId === m.log) OPEN.cmd(m.cmd, m.arg); }
  else if (m.t === 'pr-close') { if (OPEN && OPEN.logId === m.log) OPEN.close(); }
  else if (m.t === 'pr-state') { if (REMOTE && REMOTE.logId === m.log && REMOTE.port.kind === 'link') REMOTE.state(m.s); }
  else if (m.t === 'pr-closed') { if (REMOTE && REMOTE.logId === m.log && REMOTE.port.kind === 'link') REMOTE.lost(m.why === 'no script' ? `${REMOTE.port.name} has no copy of this script yet. Open this log there, then try again.` : `The prompter on ${REMOTE.port.name} was closed.`); }
}
// A linked device that goes away leaves its remote saying so.
link.onChange(l => { if (l.status !== 'connected' && REMOTE && REMOTE.port.kind === 'link') REMOTE.lost('The link to the other device was lost. Link them again to carry on.'); });

// 🖥 Second screen: the prompter in a window of its own (prompter.html), moved to another screen where the browser
// can (and the desktop app always), with this window as its remote. They talk over a BroadcastChannel: this window
// sends the script and the commands, that one answers with its state and the takes' keys pressed in it.
function promptInWindow(logId) {
  if (!mayPrompt()) return;
  const w = window.open('prompter.html', 'vdex-prompter', 'popup=yes,width=1024,height=640');
  if (!w) { toast('The window was blocked. Allow pop-ups for Vdex, then try again.'); return; }
  placeOnOtherScreen(w);
  const bc = new BroadcastChannel('vdex-prompter');
  const data = () => { const l = byId('logs', logId); return l && l.script ? { script: l.script, focus: focusOf(l) } : null; };
  let up = false;
  bc.onmessage = e => {
    const m = e.data || {};
    if (m.t === 'ready') { up = true; const d = data(); if (d) bc.postMessage({ t: 'load', ...d, from: lastLine.get(logId) || null }); }
    else if (m.t === 'state') { if (REMOTE && REMOTE.port.bc === bc) REMOTE.state(m.s); }
    else if (m.t === 'key') { if (REMOTE && REMOTE.port.bc === bc) REMOTE.key(m.key, m.code, m.shift); }
    else if (m.t === 'closed') { if (REMOTE && REMOTE.port.bc === bc) REMOTE.lost('The prompter window was closed.'); up = false; }
  };
  const unsub = subscribe(() => { if (up) { const d = data(); if (d) bc.postMessage({ t: 'update', ...d }); } });
  openRemote(logId, { kind: 'window', bc, name: 'the second screen', send: (cmd, arg) => bc.postMessage({ t: 'cmd', cmd, arg }), closeScreen: () => { bc.postMessage({ t: 'close' }); try { w.close(); } catch { /* gone */ } }, done: () => { unsub(); setTimeout(() => bc.close(), 300); } });
}
// The window onto a screen other than this one, where the browser can tell them apart (Window Management, Chrome and
// Edge, after asking once); otherwise it opens here, to be dragged across. The desktop app places it itself.
async function placeOnOtherScreen(w) {
  try {
    if (!('getScreenDetails' in window)) return;
    const d = await window.getScreenDetails();
    const other = d.screens.find(x => x !== d.currentScreen); if (!other) return;
    w.moveTo(other.availLeft, other.availTop); w.resizeTo(other.availWidth, other.availHeight);
  } catch { /* opened where it is: the person drags it */ }
}

// The keys both the prompter and a remote answer, and what a taught pedal, clicker or gamepad button does.
// act(name, arg) does it; returns whether the key was one of them. Keys taught under Controls › Pedal / remote keys
// come first (when pedals are on); the built-in keys work while keyboard shortcuts are on (Escape always does).
const ACTION_CMD = { toggle: ['toggle'], faster: ['faster'], slower: ['slower'], next: ['step', 1], prev: ['step', -1], home: ['home'], chapterNext: ['chapter', 1], chapterPrev: ['chapter', -1], bigger: ['size', 1], smaller: ['size', -1], mirror: ['mirror'], outline: ['outline'], full: ['full'], voice: ['voice'], roll: ['roll'], flag: ['flag'] };
const builtIn = e => {
  const k = e.key;
  if (k === ' ' || k === 'Enter' || k === 'k' || k === 'K' || k === 'b' || k === 'B' || k === '.') return ['toggle'];
  if (k === 'PageDown' || (P.paraKeys && k === ']')) return ['step', 1];
  if (k === 'PageUp' || (P.paraKeys && k === '[')) return ['step', -1];
  if (k === '}') return ['chapter', 1];
  if (k === '{') return ['chapter', -1];
  if (P.paraKeys && k === '0') return ['outline'];
  if (P.presets && /^[1-5]$/.test(k)) return ['preset', Number(k)];
  if (k === 'ArrowUp' || k === 'ArrowLeft') return ['slower'];
  if (k === 'ArrowDown' || k === 'ArrowRight') return ['faster'];
  if (k === '+' || k === '=') return ['size', 1];
  if (k === '-' || k === '_') return ['size', -1];
  if (k === 'Home') return ['home'];
  if (k === 'End') return ['end'];
  if (k === 'r' || k === 'R') return ['roll'];
  if (k === 'f' || k === 'F') return e.shiftKey ? ['full'] : ['flag'];
  if (k === 'm' || k === 'M') return ['mirror'];
  if (k === 'e' || k === 'E') return ['edit'];
  if (k === 'v' || k === 'V') return ['voice'];
  if (k === 'g' || k === 'G') return ['good'];
  if (k === 'n' || k === 'N') return ['ng'];
  if (k === 'Escape') return ['close'];
  return null;
};
const taught = code => { if (!P.usePedal || !P.keys) return null; const a = Object.keys(P.keys).find(x => P.keys[x] === code); return a ? ACTION_CMD[a] : null; };
function promptKey(e, act) {
  const c = taught(e.code || e.key) || (P.useKeys || e.key === 'Escape' ? builtIn(e) : null);
  if (!c) return false;
  act(...c); return true;
}
// Gamepads and USB pedals that present as one: a button pressed (not held) is its taught action, or the one being
// learnt. Polled only while one is connected (the browser says so with gamepadconnected, after a first button press),
// and stopped with the prompter, or with the page hidden. onPress(code) for each press; returns { stop, status, polling }.
function gamepads(onPress) {
  let raf = 0, prev = {}, seen = '';
  const pads = () => [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
  const poll = () => {
    raf = 0; const list = pads(); if (!list.length) return; // none left: wait for the next to connect
    for (const g of list) { seen = g.id; g.buttons.forEach((b, i) => { const k = `${g.index}:${i}`, down = b.pressed || b.value > 0.5; if (down && !prev[k]) onPress(`Pad${i}`); prev[k] = down; }); }
    raf = requestAnimationFrame(poll);
  };
  const start = () => { if (!raf && pads().length) raf = requestAnimationFrame(poll); };
  addEventListener('gamepadconnected', start); start();
  return {
    stop: () => { cancelAnimationFrame(raf); raf = 0; removeEventListener('gamepadconnected', start); },
    polling: () => !!raf,
    status: () => (seen ? `Gamepad: ${seen.replace(/\s*\(.*$/, '').slice(0, 40)}` : 'Gamepad: none detected (press a button on it).'),
  };
}
