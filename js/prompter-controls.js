// The prompter's Controls: four tabs (Essentials, Look, Script, Controls), each a stack of sections that twirl open,
// with a search across all of them, expand all and collapse all, and a ☆ that pins a section to the top of
// Essentials. It sets this screen's settings (js/prompter-stage.js P, kept on the device), or, in a remote's ⚙, the
// screen's at the other end (get gives what it last said they are, set sends a change).
//
// controlsPanel(logId, onChange, { get, set, act, goto, local, hint }): act(name, arg) does what is not a setting
// (Play, Top, Full screen, Roll, a look, Learn a key, the phone remote, Edit, Paste, Save…) and goto(id) takes the
// prompter to a line. local is false in a remote's ⚙: what only works on the screen itself is left out there.
import { h } from './util.js';
import { icon } from './icons.js';
import { byId, update } from './store.js';
import { haptic } from './a11y.js';
import { voiceSupported } from './prompter-voice.js';
import { P, SIZES, MARKS, LOOKS, LINE_COLOURS, STRENGTHS, LINE_DEF, SIDES, SHAPES, ALIGNS, FONTS, EFFECTS, THEMES, PRESETS, LOOK_PRESETS, ACTIONS, DIRS, analyse, speakersOf, quote, clampSize, colourOf, setSetting } from './prompter-stage.js';

const UI_KEY = 'logi-prompter-ui';
const readUi = () => { const def = { tab: 'essentials', open: {}, fav: [] }; try { const u = JSON.parse(localStorage.getItem(UI_KEY)) || {}; return { ...def, ...u, tab: TABS.some(t => t[0] === u.tab) ? u.tab : def.tab, open: { ...(u.open || {}) }, fav: Array.isArray(u.fav) ? u.fav : [] }; } catch { return def; } };
const saveUi = u => { try { localStorage.setItem(UI_KEY, JSON.stringify(u)); } catch { /* kept for this visit */ } };
const SVG = 'http://www.w3.org/2000/svg';
const tabIcon = paths => { const g = document.createElementNS(SVG, 'svg'); g.setAttribute('viewBox', '0 0 24 24'); g.setAttribute('aria-hidden', 'true'); g.setAttribute('class', 'pr-tab-ico'); for (const d of paths) { const x = document.createElementNS(SVG, 'path'); x.setAttribute('d', d); g.append(x); } return g; };
export const TABS = [
  ['essentials', 'Essentials', ['M6 4v16', 'M12 4v16', 'M18 4v16', 'M4 9h4', 'M10 15h4', 'M16 7h4']],
  ['look', 'Look', ['M12 3a9 9 0 1 0 0 18c1.2 0 1.6-1 1.2-2-.5-1.3.4-2.4 1.8-2.4H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3z', 'M7.5 11.5h.01', 'M10.5 7.5h.01', 'M15.5 8.5h.01']],
  ['script', 'Script', ['M6.5 3h7.5l4 4v14h-11.5z', 'M14 3v4h4', 'M9.5 11.5h5.5', 'M9.5 15h5.5', 'M9.5 18.5h3.5']],
  ['controls', 'Controls', ['M4 6h16v12H4z', 'M8 10v4', 'M6 12h4', 'M15.5 10.5h.01', 'M17.5 13.5h.01']],
];
export const LANGS = [['', 'This device’s language'], ['en-GB', 'English (UK)'], ['en-US', 'English (US)'], ['en-AU', 'English (Australia)'], ['en-CA', 'English (Canada)'], ['en-IE', 'English (Ireland)'], ['fr-FR', 'Français'], ['de-DE', 'Deutsch'], ['es-ES', 'Español'], ['it-IT', 'Italiano'], ['nl-NL', 'Nederlands'], ['pt-PT', 'Português']];
const SWATCHES = ['#ffd166', '#ffffff', '#ff5a4e', '#5fd68a', '#5b8cff', '#c9a7ff', '#33d1c6'];
const ACCENTS = ['#ffd166', '#5b8cff', '#5fd68a', '#c9a7ff', '#ff8fb1', '#33d1c6'];
const COLOUR_NAMES = { '#ffd166': 'Yellow', '#ffffff': 'White', '#ff5a4e': 'Red', '#5fd68a': 'Green', '#5b8cff': 'Blue', '#c9a7ff': 'Lilac', '#33d1c6': 'Teal', '#ff8fb1': 'Pink' };
export const SHORTCUTS = [['Space', 'Play / pause'], ['↑ ↓', 'Speed − / +'], ['← →', 'Speed − / + (as ↑ ↓)'], ['− +', 'Text size'], ['PgUp PgDn', 'Back / on a paragraph'], ['[ ]', 'Back / on a paragraph'], ['{ }', 'Previous / next chapter'], ['0', 'Outline'], ['1 – 5', 'Speed presets'], ['Home', 'Back to top'], ['R', 'Roll / cut a take'], ['F', 'Mark the line with the timecode'], ['G N', 'Rate the take just cut'], ['M', 'Mirror'], ['E', 'Edit the script'], ['Shift F', 'Full screen'], ['V', 'Voice on / off'], ['Esc', 'Put the controls away, then close']];
export const setFocus = (logId, v) => update(d => { const l = d.logs.find(x => x.id === logId); if (!l) return; l.prompt = { ...(l.prompt || {}), focus: v }; l.updatedAt = Date.now(); });
const focusOf = log => (log && log.prompt && log.prompt.focus) || '';
const labelOf = (list, v) => (list.find(x => x[0] === v) || [, ''])[1];
const norm = t => String(t).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
export const keyName = code => (!code ? '' : code.startsWith('Pad') ? `Gamepad ${code.slice(3)}` : code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '').replace(/^Numpad/, 'Num '));

export function controlsPanel(logId, onChange = () => {}, { get = () => P, set = (k, v) => setSetting(k, v), act = () => {}, goto = null, local = true, hint = '' } = {}) {
  const u = readUi();
  let query = '', find = '';
  const change = (k, v, redraw = true) => { set(k, v); if (k === 'countLen' && Number(get().count) > 0) set('count', v); haptic(); if (redraw) draw(); onChange(k); }; // the countdown's length is the countdown's, while it is on

  /* the controls a setting is made with */
  const fk = (k, v = '') => `${k}:${v}`;
  const row = (label, ...kids) => h('div', { class: 'pr-row' }, h('span', { class: 'pr-row-label' }, label), ...kids);
  const seg = (label, key, opts) => h('div', { class: 'pref', role: 'group', 'aria-label': label }, h('div', { class: 'pref-label' }, label),
    h('div', { class: 'seg wide' }, opts.map(([v, l]) => h('button', { type: 'button', class: get()[key] === v ? 'on' : '', 'aria-pressed': get()[key] === v, 'data-fk': fk(key, v), onclick: () => change(key, v) }, l))));
  const check = (label, on, then, id) => h('label', { class: 'pr-check' }, h('input', { type: 'checkbox', checked: on, 'data-fk': fk(id), 'aria-label': label, onchange: e => then(e.target.checked) }), h('span', null, label));
  const toggle = (label, key) => check(label, !!get()[key], on => change(key, on), key);
  // A slider: its value shows beside it as it moves; the setting is made as it moves and kept when let go.
  const slider = (label, key, min, max, step, show) => {
    const val = h('output', { class: 'pr-val' }, show(get()[key]));
    const input = h('input', { type: 'range', min, max, step, value: get()[key], 'aria-label': label, 'data-fk': fk(key), class: 'pr-range',
      oninput: e => { const v = Number(e.target.value); val.textContent = show(v); change(key, v, false); }, onchange: () => draw() });
    return row(label, input, val);
  };
  const select = (label, key, opts) => row(label, h('select', { 'aria-label': label, 'data-fk': fk(key), onchange: e => change(key, e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: get()[key] === v }, l))));
  const colours = (label, key, list) => row(label, h('span', { class: 'pr-swatches' },
    list.map(c => h('button', { type: 'button', class: 'pr-swatch-btn' + (colourOf(get()[key]).toLowerCase() === c ? ' on' : ''), style: `--c:${c}`, 'aria-label': `${label}: ${COLOUR_NAMES[c] || c}`, title: COLOUR_NAMES[c] || c, 'aria-pressed': colourOf(get()[key]).toLowerCase() === c, 'data-fk': fk(key, c), onclick: () => change(key, c) })),
    h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(colourOf(get()[key])) ? colourOf(get()[key]) : '#ffd166', 'aria-label': `${label}: any colour`, 'data-fk': fk(key, 'pick'), onchange: e => change(key, e.target.value) })));
  const button = (label, onclick, cls = 'btn ghost', mark = '') => h('button', { type: 'button', class: cls, onclick, 'data-fk': fk('btn', label) }, mark && [icon(mark), ' '], label); // data-fk: the focus stays on it when the panel is drawn again

  /* the sections, tab by tab; keywords help the search find what is inside one */
  const SECTIONS = [
    { id: 'takes', tab: 'essentials', icon: 'tcnotes', title: 'Takes & timecode', local: true, keys: 'roll cut take rating good timecode sync camera', body: () => act('takesView') || [] },
    { id: 'guide', tab: 'essentials', icon: 'mirror', title: 'Mirror & guide', keys: 'flip vertically upside down line position reading thickness pointer colour shape size show line band lock reset', body: p => [
      toggle('Flip vertically (upside down)', 'flip'),
      slider('Line position', 'mark', 0.1, 0.75, 0.005, v => `${(v * 100).toFixed(1)}%`),
      h('div', { class: 'seg wide' }, MARKS.map(([v, l]) => h('button', { type: 'button', class: p.mark === v ? 'on' : '', 'aria-pressed': p.mark === v, 'data-fk': fk('mark', v), onclick: () => change('mark', v) }, l))),
      slider('Line thickness', 'lineThick', 1, 8, 1, v => `${v} px`),
      colours('Pointer colour', 'lineColour', SWATCHES),
      select('Pointer shape', 'pointerShape', SHAPES),
      slider('Pointer size', 'pointerSize', 0, 96, 2, v => (v ? `${v} px` : 'auto')),
      check('Show line', p.lineLook === 'thin', on => change('lineLook', on ? 'thin' : 'arrow'), 'showline'),
      check('Hide the pointer from the talent', p.lineLook === 'hidden', on => change('lineLook', on ? 'hidden' : 'arrow'), 'hidepointer'),
      seg('Strength', 'lineStrength', STRENGTHS),
      seg('Lock it in place', 'lineLock', [[false, 'Unlocked'], [true, 'Locked']]),
      h('p', { class: 'small muted' }, 'On the prompter, drag a pointer up or down to move the line; the script stays where it is. Tap a pointer, or right-click the line, for these too.'),
      button('Reset the reading line', () => { for (const [k, v] of Object.entries(LINE_DEF)) set(k, v); draw(); onChange('mark'); }, 'btn ghost pr-line-reset'),
    ] },
    { id: 'speed', tab: 'essentials', icon: 'speed', title: 'Speed options', keys: 'countdown seconds exact speed wpm glide key step get ready timer elapsed remaining', body: p => [
      slider('Countdown', 'countLen', 1, 10, 1, v => `${v} s`),
      row('Exact speed', h('input', { type: 'number', min: 60, max: 300, step: 1, value: p.wpm, 'aria-label': 'Exact speed in words a minute', 'data-fk': fk('wpm', 'exact'), class: 'pr-num', onchange: e => change('wpm', Number(e.target.value)) }), h('span', { class: 'pr-val' }, 'wpm')),
      slider('Glide', 'glide', 0, 2, 0.1, v => (v ? `${v.toFixed(1)} s` : 'off')),
      row('Key step', h('input', { type: 'number', min: 1, max: 50, step: 1, value: p.wpmStep, 'aria-label': 'Key step in words a minute a press', 'data-fk': fk('wpmStep'), class: 'pr-num', onchange: e => change('wpmStep', Number(e.target.value)) }), h('span', { class: 'pr-val' }, 'wpm / press')),
      toggle('Show “Get ready” before the countdown', 'ready'),
      toggle('Show the elapsed / remaining timer', 'timer'),
      h('p', { class: 'small muted' }, 'Speed: ↑ ↓ ← → change it by the key step, and changes glide in smoothly. Text size: − +.'),
    ] },
    { id: 'text', tab: 'essentials', icon: 'display', title: 'Text', keys: 'align bold uppercase font highlight band letter line spacing paragraph gap effect outline shadow width column', body: () => [
      select('Align', 'align', ALIGNS),
      h('div', { class: 'pr-row pr-row-pair' }, toggle('Bold', 'bold'), toggle('UPPERCASE', 'upper')),
      select('Font', 'font', FONTS),
      toggle('Highlight band at the reading line', 'lineBar'),
      slider('Letter spacing', 'letter', 0, 10, 0.5, v => `${v} px`),
      slider('Line spacing', 'spacing', 1, 2, 0.01, v => v.toFixed(2)),
      slider('Paragraph gap', 'paraGap', 0, 2, 0.05, v => `${v.toFixed(2)} em`),
      select('Text effect', 'effect', EFFECTS),
      slider('Text width', 'width', 40, 100, 1, v => `${v}%`),
    ] },
    { id: 'appearance', tab: 'look', icon: 'contrast', title: 'Appearance', keys: 'accent colour theme dark light system panel', body: () => [
      colours('Accent', 'accent', ACCENTS),
      select('Theme', 'theme', THEMES),
      h('p', { class: 'small muted' }, 'The accent and theme are for these controls and the remote; the script’s own colours are under Colours.'),
    ] },
    { id: 'colors', tab: 'look', icon: 'palette', title: 'Colours', keys: 'background dim off-line text colour', body: () => [
      row('Background', h('input', { type: 'color', value: get().bg, 'aria-label': 'Background colour', 'data-fk': fk('bg'), onchange: e => change('bg', e.target.value) })),
      slider('Dim off-line', 'dim', 0, 90, 1, v => `${v}%`),
      row('Text', h('input', { type: 'color', value: get().fg, 'aria-label': 'Text colour', 'data-fk': fk('fg'), onchange: e => change('fg', e.target.value) })),
      h('div', { class: 'pr-looks' }, looks()),
    ] },
    { id: 'chapters', tab: 'script', icon: '§', title: 'Chapters', keys: 'chapter split label add cursor next previous', body: () => chaptersBody() },
    { id: 'import', tab: 'script', icon: 'import', title: 'Import options', keys: 'join hard-wrapped lines pdf strip markdown', body: () => [
      toggle('Join hard-wrapped lines (good for PDFs)', 'joinWrap'),
      toggle('Strip Markdown symbols on import', 'stripMd'),
    ] },
    { id: 'script', tab: 'script', icon: 'file', title: 'Script', keys: 'import file paste clear save txt replace word pdf final draft google docs edit', body: () => scriptBody() },
    { id: 'show', tab: 'script', icon: 'eye', title: 'How it shows', keys: 'directions speaker names lines to read', body: p => showBody(p) },
    { id: 'find', tab: 'script', icon: 'search', title: 'Find a line', keys: 'find search words line pickup', body: () => findBody() },
    { id: 'methods', tab: 'controls', icon: 'controls', title: 'Control methods', keys: 'keyboard shortcuts mouse wheel trackpad on-screen controls pedal gamepad custom keys phone remote voice', body: () => [
      h('p', { class: 'small muted' }, 'Choose how the prompter is driven. Turn off what you don’t use, so it can’t trigger by accident.'),
      toggle('Keyboard shortcuts', 'useKeys'),
      toggle('Mouse wheel and trackpad scroll the script', 'wheel'),
      toggle('On-screen controls (the bar on the prompter)', 'useBar'),
      toggle('Pedal, gamepad & custom keys', 'usePedal'),
      local && toggle('Phone remote', 'useRemote'), // not from a remote: switched off there, it could not switch it back on
      voiceSupported() && toggle('Voice', 'useVoice'),
      h('p', { class: 'small muted' }, 'A finger always drags the script and a tap starts and stops it. Esc always puts the controls away.'),
    ] },
    { id: 'keys', tab: 'controls', icon: 'pedal', title: 'Pedal / remote keys', local: true, keys: 'learn pedal clicker gamepad button bind binding reset', body: () => keysBody() },
    { id: 'remote', tab: 'controls', icon: 'mobile', title: 'Phone remote & second screen', local: true, keys: 'phone remote linked device second screen monitor window', body: () => act('remoteView') || [] },
    { id: 'scrolling', tab: 'controls', icon: 'settings', title: 'Scrolling features', keys: 'jump paragraph skip outline pause breaks speed presets target duration finish in', body: p => [
      toggle('Jump to paragraph', 'paraKeys'),
      h('p', { class: 'small muted pr-indent' }, '[ ] skip paragraphs · 0 outline'),
      toggle('Pause at paragraph breaks', 'pauseParas'),
      toggle('Speed presets', 'presets'),
      p.presets && h('div', { class: 'pr-presets' }, PRESETS.map((w, i) => h('button', { type: 'button', class: 'btn ghost' + (p.wpm === w ? ' on' : ''), 'data-fk': fk('preset', i + 1), onclick: () => { change('wpm', w); } }, `${i + 1} · ${w}`)), h('span', { class: 'small muted' }, 'Keys 1 – 5')),
      targetRow(),
    ] },
    { id: 'shortcuts', tab: 'controls', icon: 'keyboard', title: 'Shortcuts', keys: 'shortcuts help tour keys', body: () => [
      local && h('div', { class: 'actions' }, button('Shortcuts & help (?)', () => act('help')), button('Take the tour', () => act('tour'))),
      h('dl', { class: 'pr-keylist' }, SHORTCUTS.flatMap(([k, d]) => [h('dt', null, k.split(' ').map(x => h('kbd', null, x))), h('dd', null, d)])),
    ] },
    { id: 'voice', tab: 'controls', icon: 'mic', title: 'Voice', keys: 'voice listening follow speech language commands wake word microphone', body: p => [
      local && button(p.voice ? 'Stop listening (V)' : 'Start listening (V)', () => act('voice'), 'btn ghost pr-listen' + (p.voice ? ' on' : ''), 'mic'),
      toggle('Follow my speech (scrolls to where you are while playing)', 'follow'),
      select('Language', 'lang', LANGS),
      toggle('Voice commands while it plays', 'voiceCmds'),
      row('Wake word', h('input', { type: 'text', value: p.wake, maxlength: 24, 'aria-label': 'Wake word', 'data-fk': fk('wake'), class: 'pr-text', onchange: e => change('wake', e.target.value.trim()) })),
      h('p', { class: 'small muted' }, `It listens only while the script plays. Say e.g. “${p.wake || ''}${p.wake ? ', ' : ''}pause”, “faster”, “slower”, “next paragraph”, “previous paragraph”, “next chapter”, “back to top”, “bigger”, “smaller”, “mirror”. The wake word stops the script itself from triggering commands; clear it to use bare commands. It uses the browser’s own speech recognition (Chrome, Edge or Safari).`),
    ] },
  ].filter(s => (local || !s.local) && (s.id !== 'voice' || voiceSupported())); // no Voice where the browser cannot listen

  const looks = () => LOOK_PRESETS.map(([id, label, v]) => h('button', { type: 'button', class: 'pr-look', 'data-fk': fk('look', id), onclick: () => { for (const [k, x] of Object.entries(v)) set(k, x); haptic(); draw(); onChange('look'); } },
    h('span', { class: 'pr-look-aa', style: `background:${v.bg};color:${v.fg};font-weight:${v.bold ? 700 : 400}` }, 'Aa'), h('span', null, label)));
  // The card at the top of Essentials, never folded: what is changed most.
  const essentials = p => h('div', { class: 'pr-ess', 'data-section': 'essentials' }, h('div', { class: 'pr-ess-title' }, 'Essentials'),
    slider('Speed', 'wpm', 60, 300, 1, v => `${v} wpm`),
    slider('Text size', 'size', 0, SIZES.length - 1, 1, v => `about ${SIZES[clampSize(v)]} letters a line`),
    select('Pointer side', 'pointerSide', SIDES),
    toggle('Mirror horizontally (beam-splitter glass)', 'mirror'),
    h('label', { class: 'pr-check' }, h('input', { type: 'checkbox', checked: Number(p.count) > 0, 'data-fk': fk('count'), 'aria-label': 'Countdown before play', onchange: e => change('count', e.target.checked ? (Number(p.countLen) || 3) : 0) }), h('span', null, `Countdown before play${Number(p.count) > 0 ? ` (${p.count} s)` : ''}`)),
    h('div', { class: 'small muted' }, 'Looks: colours, font, weight and dimming together.'),
    h('div', { class: 'pr-looks' }, looks()));
  const showBody = p => {
    const log = byId('logs', logId), speakers = log && log.script ? speakersOf(log.script) : [], focus = focusOf(log);
    return [seg('Directions', 'dirs', DIRS), seg('Speaker names', 'names', [[true, 'Shown'], [false, 'Hidden']]),
      speakers.length > 1 && h('div', { class: 'pref', role: 'group', 'aria-label': 'Lines to read' }, h('div', { class: 'pref-label' }, 'Lines to read'),
        h('div', { class: 'seg wide' }, [['', 'Everyone'], ...speakers.map(x => [x, x])].map(([v, l]) => h('button', { type: 'button', class: focus === v ? 'on' : '', 'aria-pressed': focus === v, 'data-fk': fk('focus', v), onclick: () => { setFocus(logId, v); draw(); onChange('focus'); } }, l)))),
      speakers.length > 1 && h('p', { class: 'small muted' }, 'Choosing one speaker dims the others’ lines, so they are still there as cues.')];
  };
  const lines = () => { const log = byId('logs', logId); return log && log.script ? analyse(log.script, focusOf(log), get().dirs) : []; };
  const chaptersBody = () => {
    const A = lines(), ch = A.filter(a => a.chapter);
    return [h('p', { class: 'small muted' }, 'Split a long script into chapters. Each has a label, shows in the outline and on the remote, and { } go to the previous and next one (a pedal or gamepad can be taught them too).'),
      ch.length ? h('div', { class: 'pr-jump' }, ch.map(a => h('button', { class: 'pr-jump-item', type: 'button', onclick: () => goto && goto(a.id) }, '§ ' + quote(a.text))))
        : h('p', { class: 'small muted' }, 'No chapters yet. In Edit, put the cursor in a paragraph and tap “§ Make chapter”.'),
      local && button('§ Add chapter at cursor', () => act('chapterAdd'), 'btn ghost pr-chapter-add'),
      h('p', { class: 'small muted' }, 'Next / previous chapter: } {')];
  };
  const scriptBody = () => {
    const log = byId('logs', logId), sc = log && log.script;
    return [h('p', { class: 'small muted' }, sc ? `${sc.name || 'Script'} · ${sc.paras.length} lines` : 'No script yet.'),
      h('div', { class: 'actions pr-script-tools' }, button('Import file…', () => act('import'), 'btn ghost pr-replace'), local && button('Paste', () => act('paste')), local && button('Clear', () => act('clear')), button('Save .txt', () => act('save')), local && button('Edit', () => act('edit'), 'btn ghost', 'edit')),
      h('p', { class: 'small muted' }, 'Word, PDF, Final Draft, Fountain or plain text, a Google Doc, pasted text, or a script from another log. Replacing keeps your notes and their quotes.')];
  };
  const findBody = () => {
    const A = lines(), found = h('div', { class: 'pr-found' });
    const show = () => {
      const q = norm(find.trim());
      if (q.length < 2) { found.replaceChildren(); return; }
      const hits = A.filter(a => a.role !== 'cue' && norm(a.text).includes(q)).slice(0, 20);
      found.replaceChildren(...(hits.length ? hits.map(a => { const t = a.text, i = norm(t).indexOf(q), from = Math.max(0, i - 40), to = Math.min(t.length, i + q.length + 60);
        return h('button', { class: 'pr-jump-item', type: 'button', onclick: () => goto && goto(a.id) }, a.speaker && a.role !== 'head' && h('b', null, a.speaker + ' '), (from ? '…' : '') + t.slice(from, i), h('mark', null, t.slice(i, i + q.length)), t.slice(i + q.length, to) + (to < t.length ? '…' : '')); })
        : [h('p', { class: 'small muted' }, 'No line has those words.')]));
    };
    const input = h('input', { type: 'search', class: 'pr-find', placeholder: 'A few words from the line', 'aria-label': 'Find a line: a few words from it', 'data-fk': 'find', value: find, oninput: e => { find = e.target.value; show(); } });
    show();
    return [input, found];
  };
  const targetRow = () => {
    const input = h('input', { type: 'text', class: 'pr-text pr-target', value: '5:00', 'aria-label': 'Finish in, minutes and seconds', 'data-fk': 'target' });
    const go = () => { const m = /^\s*(\d+)(?::(\d{1,2}))?\s*$/.exec(input.value); if (!m) { input.setCustomValidity('mm:ss'); input.reportValidity(); return; } input.setCustomValidity(''); act('target', Number(m[1]) * 60 + (m[2] != null ? Number(m[2]) : 0)); draw(); };
    return h('div', { class: 'pref' }, h('div', { class: 'pref-label' }, 'Target duration'), row('Finish in', input, button('Set', go, 'btn ghost pr-target-set')), h('p', { class: 'small muted' }, 'Enter mm:ss, or minutes: the speed is set to read the rest of the script in that time.'));
  };
  const keysBody = () => {
    const p = get(), k = p.keys || {};
    return [h('p', { class: 'small muted' }, 'Tap Learn, then press a pedal, clicker or gamepad button. The built-in keys still work; what you teach comes first. Turn on “Pedal, gamepad & custom keys” under Control methods for them to count.'),
      h('div', { class: 'pr-binds' }, ACTIONS.map(([a, l]) => h('div', { class: 'pr-bind' }, h('span', null, l), h('kbd', { class: 'pr-bind-key' }, keyName(k[a]) || '—'),
        act('learning') === a
          ? h('button', { type: 'button', class: 'btn primary small pr-learning', 'aria-label': `Listening for ${l}: press the key or button, or tap to cancel`, 'data-fk': fk('learn', a), onclick: () => act('learn', null) }, 'Press…')
          : h('button', { type: 'button', class: 'btn ghost small', 'aria-label': `Learn a key for ${l}`, 'data-fk': fk('learn', a), onclick: () => act('learn', a) }, 'Learn'),
        h('button', { type: 'button', class: 'btn ghost small', 'aria-label': `Clear ${l}`, 'data-fk': fk('unbind', a), disabled: !k[a], onclick: () => { const n = { ...k }; delete n[a]; change('keys', n); } }, icon('close'))))),
      button('Reset bindings', () => change('keys', {}), 'btn ghost pr-binds-reset'),
      h('p', { class: 'small muted pr-pad-status' }, act('padStatus') || 'Gamepad: none detected (press a button on it).')];
  };

  /* the panel: tabs, the header, the search, and the sections */
  const rail = h('div', { class: 'pr-tabs', role: 'group', 'aria-label': 'Controls' });
  const searchIn = h('input', { type: 'search', class: 'pr-search', placeholder: 'Search settings…', 'aria-label': 'Search settings', 'data-fk': 'search', oninput: e => { query = e.target.value; draw(); } }); // the tabs too: none is lit while searching
  const allBtn = (open, label, glyph) => h('button', { type: 'button', class: 'icon-btn pr-all', 'aria-label': label, title: label, onclick: () => { for (const s of shown()) u.open[s.id] = open; saveUi(u); drawBody(); } }, glyph);
  const head = h('div', { class: 'pr-ctl-head' },
    local && h('div', { class: 'pr-ctl-acts' }, h('button', { type: 'button', class: 'btn primary pr-ctl-play', onclick: () => act('toggle') }, icon('play'), ' Play'), button('Top', () => act('home'), 'btn ghost pr-ctl-top', 'to-start'), button('Full screen', () => act('full'), 'btn ghost pr-ctl-full', 'full')),
    h('div', { class: 'pr-ctl-search' }, searchIn, allBtn(true, 'Expand all', icon('open-all')), allBtn(false, 'Collapse all', icon('close-all'))));
  const body = h('div', { class: 'pr-tabbody' });
  const box = h('div', { class: 'pr-prefs pr-ctl' }, rail, h('div', { class: 'pr-ctl-main' }, head, hint && h('p', { class: 'small pr-panel-hint' }, hint), body));

  const shown = () => { const q = norm(query.trim()); return q ? SECTIONS : SECTIONS.filter(s => s.tab === u.tab || (u.tab === 'essentials' && u.fav.includes(s.id))); }; // with the favourites pinned in Essentials
  const section = (s, p, forceOpen) => {
    const pinned = u.fav.includes(s.id);
    const d = h('details', { class: 'twirl pr-twirl', 'data-twirl': s.id, open: forceOpen || !!u.open[s.id] },
      h('summary', { 'data-fk': `twirl:${s.id}` }, h('span', { class: 'pr-twirl-ico', 'aria-hidden': 'true' }, icon(s.icon, 'key')), h('span', { class: 'twirl-name' }, s.title),
        h('button', { type: 'button', class: 'pr-star' + (pinned ? ' on' : ''), 'aria-pressed': pinned, 'aria-label': pinned ? `Unpin ${s.title}` : `Pin ${s.title} to Essentials`, title: pinned ? 'Unpin' : 'Pin to the top of Essentials', 'data-fk': fk('star', s.id), onclick: e => { e.preventDefault(); e.stopPropagation(); u.fav = pinned ? u.fav.filter(x => x !== s.id) : [...u.fav, s.id]; saveUi(u); drawBody(); } }, icon(pinned ? 'star' : 'star-off'))),
      h('div', { class: 'twirl-body' }, ...[].concat(s.body(p)).filter(Boolean)));
    d.addEventListener('toggle', () => { if (!forceOpen && u.open[s.id] !== d.open) { u.open[s.id] = d.open; saveUi(u); } });
    return d;
  };
  const drawBody = () => {
    const p = get(), q = norm(query.trim()), y = body.scrollTop;
    const had = box.contains(document.activeElement) && document.activeElement !== searchIn ? document.activeElement.dataset.fk : null;
    let kids;
    if (q) {
      kids = SECTIONS.map(s => { const d = section(s, p, true); return norm(`${s.title} ${s.keys} ${d.textContent}`).includes(q) ? d : null; }).filter(Boolean);
      if (norm('essentials speed text size pointer side mirror countdown looks contrast night paper broadcast').includes(q)) kids.unshift(essentials(p));
      if (!kids.length) kids = [h('p', { class: 'small muted' }, 'No setting matches that.')];
    } else {
      kids = [];
      if (u.tab === 'essentials') {
        kids.push(essentials(p));
        const pins = SECTIONS.filter(s => u.fav.includes(s.id) && s.tab !== 'essentials');
        if (pins.length) kids.push(h('div', { class: 'pr-favs-title small muted' }, icon('star'), ' Favourites'), ...pins.map(s => section(s, p)));
      }
      kids.push(...SECTIONS.filter(s => s.tab === u.tab).map(s => section(s, p)));
    }
    body.replaceChildren(...kids);
    body.scrollTop = y;
    if (had) { const el = box.querySelector(`[data-fk="${CSS.escape(had)}"]`); if (el) el.focus({ preventScroll: true }); }
  };
  const draw = () => {
    const had = box.contains(document.activeElement) ? document.activeElement.dataset.fk : null;
    rail.replaceChildren(...TABS.map(([id, label, paths]) => h('button', { type: 'button', class: 'pr-tab' + (u.tab === id && !query ? ' on' : ''), 'data-tab': id, 'aria-pressed': u.tab === id, 'data-fk': `tab:${id}`, onclick: () => { u.tab = id; saveUi(u); query = ''; searchIn.value = ''; body.scrollTop = 0; draw(); } }, tabIcon(paths), h('span', null, label))));
    drawBody();
    if (had && had.startsWith('tab:')) box.querySelector(`[data-fk="${had}"]`)?.focus({ preventScroll: true });
  };
  draw();
  box.redraw = draw; // what the keys or the buttons changed meanwhile (the speed, the text size)
  box.show = (tab, id) => { u.tab = tab; query = ''; searchIn.value = ''; if (id) u.open[id] = true; saveUi(u); draw(); return box.querySelector(`[data-twirl="${id}"]`) || box.querySelector(`[data-section="${id}"]`); }; // for the walkthrough
  return box;
}

/* The reading line's own menu (a pointer tapped or held, or the line right-clicked), with the same controls as
   Essentials › Mirror & guide: the highlight bar first, then the pointer, its colour and strength, the lock, Reset. */
export function lineMenuBody(change) {
  const p = P, b = (key, v, l) => h('button', { type: 'button', class: p[key] === v ? 'on' : '', 'aria-pressed': p[key] === v, onclick: () => change(key, v) }, l);
  const seg = (label, key, opts) => h('div', { class: 'pref', role: 'group', 'aria-label': label }, h('div', { class: 'pref-label' }, label), h('div', { class: 'seg wide' }, opts.map(([v, l]) => b(key, v, l))));
  return [
    seg('Highlight bar', 'lineBar', [[true, 'On'], [false, 'Off']]),
    seg('Pointer', 'lineLook', LOOKS),
    h('div', { class: 'pref', role: 'group', 'aria-label': 'Colour' }, h('div', { class: 'pref-label' }, 'Colour'),
      h('div', { class: 'seg wide pr-colours' }, LINE_COLOURS.map(([v, l]) => h('button', { type: 'button', class: p.lineColour === v ? 'on' : '', 'aria-pressed': p.lineColour === v, onclick: () => change('lineColour', v) }, h('i', { class: 'pr-swatch', 'data-colour': v, 'aria-hidden': 'true' }), l)))),
    seg('Strength', 'lineStrength', STRENGTHS),
    seg('Lock it in place', 'lineLock', [[false, 'Unlocked'], [true, 'Locked']]),
    h('button', { class: 'btn ghost pr-line-reset', type: 'button', onclick: () => { for (const [k, v] of Object.entries(LINE_DEF)) change(k, v); } }, 'Reset the reading line'),
  ];
}
export { labelOf };
