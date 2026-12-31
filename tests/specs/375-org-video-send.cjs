// Vdex for Organisations, review copies of videos in a team's chat (docs/organisations-design.md §15.20; idea 26b,
// track B5c). A message with a video offers Videos: Original video, as filmed (the default) or Review copy, 1080p.
// The original goes untouched unless the person chooses the copy; the copy is made on the sender's device, named so
// everyone knows what it is ('… (review copy, 1080p).mp4'), and the other member plays it. Where a copy cannot be
// made or would not be smaller, the original goes and the sender is told why. A video over 200 MB, which cannot go
// as filmed, may go as a review copy; a device that cannot make one refuses it as before. No new key travels in the
// message, so an older Vdex reads it (spec 193). Real devices against the organisation Worker in workerd.
const { chromium } = require('playwright');
const crypto = require('crypto'), path = require('path');
const { pair, S, attach, sentFiles, fetchBack, until } = require(path.join(__dirname, '../org-smaller-team.cjs'));
const { clipTools } = require(path.join(__dirname, '../org-video-clip.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const OLD_KEYS = ['fid', 'name', 'type', 'size', 'n', 'key', 'nonce', 'thumb', 'w', 'h', 'secs', 'z', 'raw', 'hash'];   // what a file in a message could carry before B5c

(async () => {
  const browser = await chromium.launch(); let org;
  try {
    const t = await pair(browser, 'vid375'); org = t.org; const { a, b } = t;
    for (const d of [a, b]) await d.page.evaluate(clipTools);
    const clip = async (o, name) => Buffer.from(await b.page.evaluate(async o => { const u = new Uint8Array(await (await CLIP.make(o)).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }, o), 'base64');
    const camera = await clip({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 });
    const send = async (text, files, review) => {
      await attach(b, files);
      const offered = await b.page.evaluate(s => { const sel = document.querySelector(s + ' .org-review select'); return sel ? { value: sel.value, label: (document.querySelector('label[for="' + sel.id + '"]') || {}).textContent, disabled: sel.disabled, hint: (document.getElementById(sel.getAttribute('aria-describedby')) || {}).textContent } : null; }, S);
      if (review) await b.page.selectOption(S + ' .org-review select', 'review');
      await b.page.evaluate(() => { O.toasts.length = 0; });
      await b.page.fill(S + ' .org-input', text); await b.page.click(S + ' .org-send');
      const m = await until(async () => { const x = await sentFiles(b, files.length, 1000); return x && x.text === text && x; }, 120000);
      return { offered, m };
    };

    // --- as filmed, by default ---
    let r = await send('TEAM-SECRET rushes', [{ name: 'A001_C002.mp4', mimeType: 'video/mp4', buffer: camera }], false);
    ok('a message with a video offers Videos: Original video, as filmed (chosen) or Review copy, 1080p', r.offered && r.offered.value === 'original' && r.offered.label === 'Videos' && !r.offered.disabled && /never changed/.test(r.offered.hint), r.offered);
    ok('…and unless the person chooses the copy, the video goes as filmed, byte for byte', r.m && r.m.files[0].size === camera.length && r.m.files[0].name === 'A001_C002.mp4' && sha(await fetchBack(a, 0)) === sha(camera), r.m && r.m.files);

    // --- a review copy, chosen ---
    const tray0 = await (async () => { await attach(b, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('TEAM-SECRET notes') }]); const x = await b.page.evaluate(s => !!document.querySelector(s + ' .org-review select'), S); await b.page.evaluate(s => document.querySelector(s + ' .org-chip-x').click(), S); return x; })();
    ok('(a message without a video does not offer it)', tray0 === false);
    r = await send('TEAM-SECRET review this', [{ name: 'A001_C002.mp4', mimeType: 'video/mp4', buffer: camera }], true);
    const f = r.m && r.m.files[0];
    ok('chosen, a review copy goes instead: named so everyone knows what it is, an MP4, much smaller', f && f.name === 'A001_C002 (review copy, 1080p).mp4' && f.type === 'video/mp4' && f.size < camera.length * 0.8, f);
    ok('…carrying no key an older Vdex would refuse (the name says what it is)', f && Object.keys(f).every(k => OLD_KEYS.includes(k)), f && Object.keys(f));
    const got = await fetchBack(a, 0);
    const look = await a.page.evaluate(async b64 => CLIP.look(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'video/mp4' })), got.toString('base64'));
    ok('…and the other member gets it and plays it: 1920 × 1080, the clip\'s length', look.w === 1920 && look.h === 1080 && Math.abs(look.secs - 2) < 0.15, look);
    const shown = await until(() => a.page.evaluate(s => [...document.querySelectorAll(s + ' .org-msg')].pop().textContent, S), 10000);
    ok('…seeing "review copy, 1080p" in the chat', /Review copy, 1080p · /.test(shown || ''), shown);
    const toast = await b.page.evaluate(() => O.toasts.join(' | '));
    ok('the sender is told how much was saved', /^Saved /.test(toast), toast);

    // --- when a copy would not be smaller: the original, and why ---
    const tiny = await clip({ codec: 'avc', w: 320, h: 180, secs: 2, fps: 30, bitrate: 100e3, audio: false });
    r = await send('TEAM-SECRET tiny', [{ name: 'tiny.mp4', mimeType: 'video/mp4', buffer: tiny }], true);
    const note = await until(() => b.page.evaluate(() => O.toasts.find(x => /tiny\.mp4/.test(x))), 10000);
    ok('a clip a review copy would not make smaller goes as filmed, and the sender is told why', r.m && r.m.files[0].size === tiny.length && r.m.files[0].name === 'tiny.mp4' && note === 'tiny.mp4: A review copy would not have been smaller. The original was sent.', { note, f: r.m && r.m.files[0] });

    // --- over 200 MB: only a review copy can go ---
    const big = await b.page.evaluate(async s => {
      const u = new Uint8Array(await (await CLIP.make({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 })).arrayBuffer()), n = 201 * 1048576, pad = new Uint8Array(1048576);
      const head = new Uint8Array(8); new DataView(head.buffer).setUint32(0, n); head.set([102, 114, 101, 101], 4);
      const file = new File([u, head, ...Array.from({ length: 201 }, () => pad).map((p, i) => (i ? p : p.subarray(8)))], 'B002_C010.mp4', { type: 'video/mp4' });
      const dt = new DataTransfer(); dt.items.add(file); const input = document.querySelector(s + ' .org-input');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 200));
      const sel = document.querySelector(s + ' .org-review select'), note = document.querySelector(s + ' .org-composer [aria-live], ' + s + ' .org-note');
      return { size: file.size, chips: document.querySelectorAll(s + ' .org-chip').length, value: sel && sel.value, disabled: sel && sel.disabled, said: (note || {}).textContent || document.querySelector(s).textContent.match(/larger than 200 MB[^.]*\./) + '' };
    }, S);
    ok('a video over 200 MB is taken into the message only as a review copy (the choice fixed, and said)', big.size > 200 * 1048576 && big.chips === 1 && big.value === 'review' && big.disabled === true && /larger than 200 MB, so only a review copy can go/.test(big.said), big);
    await b.page.evaluate(() => { O.toasts.length = 0; });
    await b.page.fill(S + ' .org-input', 'TEAM-SECRET the long take'); await b.page.click(S + ' .org-send');
    const m3 = await until(async () => { const x = await sentFiles(b, 1, 1000); return x && x.text === 'TEAM-SECRET the long take' && x; }, 180000);
    ok('…and goes as one: well under 200 MB', m3 && m3.files[0].name === 'B002_C010 (review copy, 1080p).mp4' && m3.files[0].size < 20 * 1048576, m3 && m3.files);
    // --- a video over 200 MB beside one under it: only the large one is forced, the other goes as the person chose ---
    const mixed = await b.page.evaluate(async s => {
      const u = new Uint8Array(await (await CLIP.make({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 })).arrayBuffer()), n = 201 * 1048576, pad = new Uint8Array(1048576);
      const head = new Uint8Array(8); new DataView(head.buffer).setUint32(0, n); head.set([102, 114, 101, 101], 4);
      const large = new File([u, head, ...Array.from({ length: 201 }, () => pad).map((p, i) => (i ? p : p.subarray(8)))], 'B003_C011.mp4', { type: 'video/mp4' });
      const small = new File([await CLIP.make({ codec: 'avc', w: 2560, h: 1440, secs: 1, fps: 15, bitrate: 20e6 })], 'A002_C001.mp4', { type: 'video/mp4' });
      window.SMALL = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await small.arrayBuffer()))).map(x => x.toString(16).padStart(2, '0')).join('');
      const dt = new DataTransfer(); dt.items.add(large); dt.items.add(small);
      document.querySelector(s + ' .org-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 200));
      const sel = document.querySelector(s + ' .org-review select');
      return { chips: document.querySelectorAll(s + ' .org-chip').length, value: sel && sel.value, disabled: sel && sel.disabled, hint: sel && (document.getElementById(sel.getAttribute('aria-describedby')) || {}).textContent, small: small.size };
    }, S);
    ok('with a video over 200 MB and one under it, the choice stays open for the smaller one (Original chosen), and the hint says only the large one must be a copy', mixed.chips === 2 && mixed.disabled === false && mixed.value === 'original' && /over 200 MB/.test(mixed.hint || '') && /other/.test(mixed.hint || ''), mixed);
    await b.page.evaluate(() => { O.toasts.length = 0; });
    await b.page.fill(S + ' .org-input', 'TEAM-SECRET one large, one not'); await b.page.click(S + ' .org-send');
    const m4 = await until(async () => { const x = await sentFiles(b, 2, 1000); return x && x.text === 'TEAM-SECRET one large, one not' && x; }, 180000);
    const smallBack = m4 ? sha(await fetchBack(a, 1)) : '';
    ok('…the large one goes as a review copy, and the smaller one as filmed, byte for byte', m4 && m4.files[0].name === 'B003_C011 (review copy, 1080p).mp4' && m4.files[1].name === 'A002_C001.mp4' && m4.files[1].size === mixed.small && smallBack === await b.page.evaluate(() => window.SMALL), m4 && m4.files.map(x => [x.name, x.size]));

    const refused = await b.page.evaluate(async s => {
      const VE = window.VideoEncoder; window.VideoEncoder = undefined;
      try {
        const file = new File([new Uint8Array(8), new Blob([new Uint8Array(201 * 1048576)])], 'C003.mp4', { type: 'video/mp4' }), dt = new DataTransfer(); dt.items.add(file);
        document.querySelector(s + ' .org-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 200));
        return { chips: document.querySelectorAll(s + ' .org-chip').length, said: (document.querySelector(s).textContent.match(/C003\.mp4 is larger than 200 MB[^.]*\./) || [''])[0] };
      } finally { window.VideoEncoder = VE; }
    }, S);
    ok('…while a device that cannot make review copies refuses it as before (no choice offered)', refused.chips === 0 && /the most a file in chat can be/.test(refused.said), refused);

    // --- over 200 MB, and no copy can be made of it: nothing is sent, and the sender is told why ---
    const junk = await b.page.evaluate(async s => {
      const file = new File([new Uint8Array(4096), new Blob([new Uint8Array(201 * 1048576)])], 'D004.mp4', { type: 'video/mp4' }), dt = new DataTransfer(); dt.items.add(file);
      document.querySelector(s + ' .org-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 200));
      document.querySelector(s + ' .org-input').value = 'TEAM-SECRET broken take'; document.querySelector(s + ' .org-send').click();
      const end = Date.now() + 30000; let p = '';
      while (Date.now() < end && !p) { await new Promise(r => setTimeout(r, 100)); const m = [...document.querySelectorAll(s + ' .org-msg.failed')].pop(); p = m ? (m.querySelector('.org-msg-problem') || {}).textContent || '' : ''; }
      const m = [...document.querySelectorAll(s + ' .org-msg.failed')].pop(), d = m && [...m.querySelectorAll('button')].find(x => x.textContent === 'Discard'); if (d) d.click();
      return { problem: p, last: (await O.room('g')).pop().text };
    }, S);
    ok('a video over 200 MB that no review copy can be made of is not sent at all, and the sender is told why', /^D004\.mp4 is larger than 200 MB, and vdex cannot read this kind of video on this device/.test(junk.problem) && junk.last !== 'TEAM-SECRET broken take', junk);

    // --- a send that is tried again (no connection at first) neither makes the copy again nor names it twice ---
    await b.page.evaluate(() => { const VE = window.VE0 = window.VideoEncoder; window.ENCS = 0; window.VideoEncoder = class extends VE { constructor(o) { super(o); window.ENCS++; } }; });
    let cut = 0; const once = route => (route.request().method() === 'POST' && !cut ? (cut++, route.abort('internetdisconnected')) : route.continue());
    await b.ctx.route(/\/t\/[^/]+\/files$/, once);
    r = await send('TEAM-SECRET again', [{ name: 'A001_C004.mp4', mimeType: 'video/mp4', buffer: camera }], true);
    await b.ctx.unroute(/\/t\/[^/]+\/files$/, once);
    const encs = await b.page.evaluate(() => { window.VideoEncoder = window.VE0; return window.ENCS; });
    ok('a review copy whose sending was tried again goes once, named once (no connection at first)', cut === 1 && r.m && r.m.files[0].name === 'A001_C004 (review copy, 1080p).mp4', { cut, names: r.m && r.m.files.map(x => x.name) });
    ok('…and the copy made the first time is used again, not made a second time', encs === 1, encs);

    // --- stopped while the copy is being made ---
    await attach(b, [{ name: 'A001_C003.mp4', mimeType: 'video/mp4', buffer: await clip({ codec: 'avc', w: 2560, h: 1440, secs: 6, fps: 30, bitrate: 20e6 }) }]);
    await b.page.selectOption(S + ' .org-review select', 'review');
    await b.page.fill(S + ' .org-input', 'TEAM-SECRET stop me'); await b.page.click(S + ' .org-send');
    const making = await until(() => b.page.evaluate(s => { const m = [...document.querySelectorAll(s + ' .org-msg.pending')].pop(); return m && /Making a review copy of A001_C003\.mp4( · \d+%)?/.test(m.textContent) && m.textContent.match(/Making a review copy of A001_C003\.mp4( · \d+%)?/)[0]; }, S), 30000);
    ok('while it is made the message says so, with how far it is', !!making, making);
    await b.page.evaluate(s => { const m = [...document.querySelectorAll(s + ' .org-msg.pending')].pop(); [...m.querySelectorAll('button')].find(x => x.textContent === 'Stop and discard').click(); }, S);
    await new Promise(r => setTimeout(r, 1500));
    const after = await b.page.evaluate(async s => ({ pending: document.querySelectorAll(s + ' .org-msg.pending').length, last: (await O.room('g')).pop().text }), S);
    ok('…and Stop and discard stops it: nothing is sent', after.pending === 0 && after.last !== 'TEAM-SECRET stop me', after);

    ok('nothing of the videos was sent in plain', a.plainSent.length === 0 && b.plainSent.length === 0, [a.plainSent, b.plainSent]);
    for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop(); await browser.close();
})();
