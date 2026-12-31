// Vdex for Organisations with Vdex's own icons (js/icons.js, "Brass key"; the owner's note of 27 December 2026): the
// Team page's groups, Availability, chat, the reports, Team Budget, the team's parts of Equipment (scan, damage, the
// log, overdue), a clash and an import show drawings and no emoji or symbol of the device's. A key only for a group or
// a menu row, plain marks in buttons and lines; every control is named in words as before; what goes into a message
// stays as it was. Real devices against the Worker. VDEX_SHOTS=folder keeps pictures of each screen.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, SHOTS = process.env.VDEX_SHOTS || '';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(150); } };
const day = n => { const t = new Date(); t.setDate(t.getDate() + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const wk = n => day(n - (new Date().getDay() + 6) % 7);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
// What is wrong in a part of the page: a symbol in its words (arrows between two words are words), a drawing that is
// empty, read aloud or misshapen, a key inside a button that is no menu row; and the drawings that are there, in order.
const look = (d, sel) => d.page.evaluate(sel => {
  const out = { n: 0, sym: [], bad: [], i: [], keys: [] }, re = /\p{Extended_Pictographic}|[\u2190\u2191\u2193-\u21ff\u2300-\u23ff\u25a0-\u27bf\u2b00-\u2bff\u22ef\u2039\u203a]/u;
  for (const root of document.querySelectorAll(sel)) {
    out.n++;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) if (re.test(t.data)) out.sym.push(t.data.trim().slice(0, 60));
    for (const s of root.querySelectorAll('svg.vi')) {
      const r = s.getBoundingClientRect(), key = s.classList.contains('vi-key'); out.i.push(s.dataset.i); if (key) out.keys.push(s.dataset.i);
      if (!s.childNodes.length || !s.closest('[aria-hidden="true"]') || (r.width && (Math.abs(r.width - r.height) > 1 || r.width < 12)) || (key && s.closest('button:not(.more-item)'))) out.bad.push(s.dataset.i + ' ' + r.width + 'x' + r.height);
    }
    for (const b of root.querySelectorAll('button')) if (!(b.getAttribute('aria-label') || b.textContent).trim()) out.bad.push('no name: ' + b.className);
  }
  return out;
}, sel);
const good = (r, ...marks) => r.n > 0 && !r.sym.length && !r.bad.length && marks.every(m => r.i.includes(m));
const shot = async (d, name, scope = '') => {
  if (!SHOTS) return; const was = d.page.viewportSize();
  for (const [size, w, h] of [['phone', 375, 800], ['computer', 1280, 860]]) {
    await d.page.setViewportSize({ width: w, height: h });
    for (const scheme of ['dark', 'light']) {
      await d.page.evaluate(([s, x]) => { document.documentElement.dataset.scheme = s; const e = x && document.querySelector(x); if (e) e.scrollIntoView({ block: 'center' }); document.querySelectorAll('.toast').forEach(t => t.remove()); }, [scheme, scope]);
      await sleep(350); await d.page.screenshot({ path: path.join(SHOTS, `icons-team-${name}-${size}-${scheme}.png`) });
    }
  }
  await d.page.evaluate(() => { delete document.documentElement.dataset.scheme; }); await d.page.setViewportSize(was); await sleep(150);
};
const shut = d => d.page.evaluate(() => document.querySelectorAll('.sheet-back').forEach(x => x.querySelector('.sheet-tools .icon-btn:last-child').click()));

(async () => {
  let org = null; const browser = await chromium.launch(), dev = SHOTS ? { newContext: o => browser.newContext({ ...o, deviceScaleFactor: 2, colorScheme: 'dark' }) } : browser;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(dev), b = await B.device(dev);
    await B.startTeam(org, a, 'ada@example.com'); await a.page.evaluate(async () => { await O.team.admin.rename('Harbour Films'); await O.settle(); });
    const inv = await a.page.evaluate(() => O.team.admin.invite({ email: 'bea@example.com', name: 'Bea Marsh', pages: ['bookings', 'crew', 'gear'] }));
    const s = await B.signIn(org, b, 'bea@example.com', 'join'), i = s.invitations.find(x => x.mid === inv.mid);
    await b.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.apprReady && O.team.budgetReady !== false; }));
    await a.page.evaluate(async D => {
      const up = O.store.upsert, T = Date.now(), bk = (id, title, o) => up('bookings', { id, title, status: 'Confirmed', gear: [], crew: [], updatedAt: T, ...o });
      up('gear', { id: 'g1', name: 'Zoom lens 24-70', category: 'Lens', qty: 1, value: 1800, updatedAt: T, log: ['service', 'clean', 'calibration', 'check', 'repair', 'firmware', 'damage', 'other'].map((kind, n) => ({ id: 'e' + n, date: D.log[n], kind, note: '' })) });
      up('gear', { id: 'g2', name: 'Gimbal', category: 'Support', qty: 1, serviceDue: D.past, updatedAt: T }); up('gear', { id: 'g3', name: 'Studio monitor', category: 'Monitor', qty: 1, condition: 'repair', conditionNote: 'Cracked screen', updatedAt: T });
      up('gear', { id: 'g4', name: 'Tripod', category: 'Support', qty: 1, serviceDue: D.soon, updatedAt: T }); up('gear', { id: 'g5', name: 'Old light', category: 'Lighting', qty: 1, condition: 'retired', updatedAt: T });
      up('crew', { id: 'c1', name: 'Sam Reed', updatedAt: T });
      bk('b1', 'Harbour film', { date: D.d1, endDate: D.d2, gear: ['g1', 'g3'], crew: ['c1'] }); bk('b2', 'Lighthouse interview', { date: D.d1, gear: ['g1'], crew: ['c1'] });
      await O.settle();
      const C = await import('./js/org/checkout.js'); await C.checkOut(O.team, ['g2'], { to: O.team.me.mid, due: D.past }); await O.settle();
    }, { past: day(-3), soon: day(10), d1: day(8), d2: day(9), log: [...Array(8)].map((_, n) => day(-10 - n)) });

    /* ---- the Team page ---- */
    await a.page.evaluate(async () => { localStorage.setItem('logi-team-open', '[]'); await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-group')); });
    let r = await look(a, '.org-group > summary');
    ok('each of the Team page’s groups has its mark on a key', good(r) && r.keys.join() === 'chat,devices,files,money,people,planning,settings', r);
    ok('…and is named by its words alone', await a.page.evaluate(() => [...document.querySelectorAll('.org-group .twirl-ico')].every(x => x.getAttribute('aria-hidden') === 'true' && !x.textContent)));
    await shot(a, 'page');
    await a.page.evaluate(() => { for (const g of document.querySelectorAll('.org-group')) g.querySelector('summary').click(); }); await until(() => a.page.evaluate(() => !!document.querySelector('.org-avail table') && !!document.querySelector('.org-reports'))); await sleep(1500);
    r = await look(a, '#page .org-group'); r.sym = r.sym.filter(x => !/→/.test(x));
    ok('with every group open no section has a symbol of the device’s', good(r, 'insurance', 'chart'), r);
    await shot(a, 'reports', '.org-reports');

    /* ---- Availability ---- */
    await a.page.evaluate(async ([m, w]) => { const u = await import('./js/org/avail-ui.js'); for (const [d, kind, part] of [[w[0], 'available', ''], [w[1], 'unavailable', ''], [w[2], 'unavailable', 'am'], [w[4], 'off', '']]) await u.setDay(O.team, m, d, kind, part); await O.settle(); }, [inv.mid, [0, 1, 2, 3, 4].map(wk)]).catch(() => {});
    const sq = n => a.page.evaluate(([m, d]) => { const c = document.querySelector(`[data-fk="av-${m}-${d}"]`), s = c && c.querySelector('.org-av-mark svg'); return [s ? s.dataset.i : '', c ? c.getAttribute('aria-label') : '']; }, [inv.mid, wk(n)]);
    await until(async () => (await sq(4))[0]);
    const week = await Promise.all([0, 1, 2, 3].map(sq));
    ok('a day’s square is ticked, crossed or half, and empty with nothing said; its name says which', week.map(x => x[0]).join() === 'check,close,half,' && /Bea Marsh.*Available/.test(week[0][1]) && /Unavailable/.test(week[1][1]) && /Nothing said/.test(week[3][1]), week);
    r = await look(a, '.org-avail'); ok('the grid, its key and its back and next have drawings, none on a key', good(r, 'check', 'close', 'half', 'help', 'back', 'next') && !r.keys.length, r);
    ok('…and the key reads as before without them', /free · +busy · +busy part of the day · +time off asked for · B on a booking/.test(await a.page.textContent('.org-av-key')), await a.page.textContent('.org-av-key'));
    const line = await a.page.evaluate(() => [...document.querySelector('.org-av-move').children].map(x => { const b = x.getBoundingClientRect(); return Math.round(b.top + b.height / 2); })); ok('…back, the days shown and next stand on one line', Math.max(...line) - Math.min(...line) < 3, line);
    await shot(a, 'availability', '.org-avail');
    await a.page.click(`[data-fk="av-${inv.mid}-${wk(1)}"]`); await a.page.waitForSelector('.more-menu');
    r = await look(a, '.more-menu'); ok('a day’s menu has a key on every row', good(r) && r.keys.join() === 'check,close,half,half,close,close,erase,more', r);
    if (SHOTS) { await sleep(600); await a.page.screenshot({ path: path.join(SHOTS, 'icons-team-day-menu-phone.png') }); }
    await a.page.emulateMedia({ forcedColors: 'active' }); await sleep(300); if (SHOTS) await a.page.screenshot({ path: path.join(SHOTS, 'icons-team-day-menu-forced.png') });
    const on = await a.page.evaluate(() => { const p = document.createElement('i'); p.style.cssText = 'forced-color-adjust:none;background:Highlight;color:HighlightText'; document.body.append(p); const q = x => { const c = getComputedStyle(x); return c.backgroundColor + ' ' + c.color; }, want = q(p); p.remove(); return ['.org-av-seg [aria-pressed="true"]', '.more-item[aria-checked="true"]', '.org-av-seg [aria-pressed="false"]'].map(s => q(document.querySelector(s)) === want); });
    ok('in the device’s own colours what is chosen (Week, the day’s kind) has its colours for that', on.join() === 'true,true,false', on); await a.page.emulateMedia({ forcedColors: 'none' });
    await a.page.keyboard.press('Escape'); await a.page.waitForSelector('.more-menu', { state: 'detached' });

    /* ---- chat ---- */
    await a.page.evaluate(() => { window.vdexTeam.openChat({ room: 'g' }); }); await a.page.waitForSelector('.org-chat-sheet .org-input');
    await a.page.fill('.org-chat-sheet .org-input', 'Call time is 7:30, see you at the pier ✅'); await a.page.click('.org-chat-sheet .org-send'); await a.page.waitForSelector('.org-chat-sheet .org-msg-more');
    ok('what a person typed keeps its emoji', /pier ✅/.test(await a.page.textContent('.org-chat-sheet .org-msg-text')));
    await a.page.locator('.org-chat-sheet input[type=file]').first().setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }, { name: 'still.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') }]);
    await a.page.waitForSelector('.org-chat-sheet .org-chip-x');
    r = await look(a, '.org-chat-sheet .org-composer, .org-chat-sheet .org-msg-tools'); ok('chat’s buttons, its files and what is taken out again are drawn, plain', good(r, 'clip', 'camera', 'file', 'close', 'more') && !r.keys.length, r);
    ok('…and named: each file by its name', await a.page.evaluate(() => [...document.querySelectorAll('.org-chat-sheet .org-chip-x')].some(x => x.getAttribute('aria-label') === 'Remove notes.txt')));
    await shot(a, 'chat'); await a.page.evaluate(() => { while (document.querySelector('.org-chat-sheet .org-chip-x')) document.querySelector('.org-chat-sheet .org-chip-x').click(); }); await shut(a);

    /* ---- the reports ---- */
    for (const [rep, name, marks] of [['assets', 'report-assets', ['warn', 'download', 'print']], ['use', 'report-use', ['download']]]) {
      await a.page.evaluate(k => document.querySelector(`[data-report="${k}"]`).click(), rep); await a.page.waitForSelector('.sheet .org-rep'); await sleep(400);
      r = await look(a, '.sheet .sheet-body'); ok(`the report "${name}" has plain drawings only`, good(r, ...marks) && !r.keys.length, r); await shot(a, name); await shut(a);
    }

    /* ---- Team Budget ---- */
    await a.page.evaluate(async () => { await window.logiGo('budget'); await O.wait(() => document.querySelector('.tb-page .twirl')); });
    r = await look(a, '.tb-page .twirl > summary'); ok('each of Team Budget’s sections has its mark on a key', good(r) && r.keys.join() === 'company,shoot,people,folder,forecast,receipt,money,whatif,report', r);
    await a.page.evaluate(() => { document.querySelectorAll('.tb-page .twirl').forEach(x => { x.open = true; }); }); await sleep(300);
    r = await look(a, '.tb-page'); r.sym = r.sym.filter(x => !/→/.test(x)); ok('…and nothing in them is a symbol of the device’s', good(r, 'download', 'print'), r);
    await a.page.evaluate(() => { document.querySelectorAll('.tb-page .twirl').forEach(x => { x.open = false; }); }); await shot(a, 'budget', '.tb-page .twirl:nth-of-type(4)');

    /* ---- Equipment: the team's own parts ---- */
    await a.page.evaluate(async () => { await window.logiGo('gear'); await O.wait(() => document.querySelector('.org-upkeep-notice') && document.querySelector('.org-gear-late') && document.querySelector('.org-damage-btn')); });
    r = await look(a, '.org-gear-ops, .org-upkeep-notice, .org-upkeep-line, .org-damage-btn'); ok('overdue, Scan, in repair, service due, due soon, retired and Report damage are drawn, plain', good(r, 'warn', 'scan', 'repair', 'service', 'soon', 'blocked') && !r.keys.length, r);
    ok('…with the words as they were', await a.page.evaluate(() => /^ ?1 overdue: Gimbal/.test(document.querySelector('.org-gear-late').textContent) && /In repair: Studio monitor/.test(document.querySelector('.org-upkeep-notice').textContent) && document.querySelector('.org-damage-btn').textContent.trim() === 'Report damage'));
    await shot(a, 'equipment'); await a.page.evaluate(() => document.querySelector('[data-gear-scan]').click()); await a.page.waitForSelector('.sheet #org-scan-code'); r = await look(a, '.sheet .sheet-body'); ok('…and the scan sheet has no symbol', r.n > 0 && !r.sym.length && !r.bad.length, r); await shut(a);
    await a.page.evaluate(async () => { (await import('./js/org/upkeep.js')).logSheet(O.team, O.store.byId('gear', 'g1')); }); await a.page.waitForSelector('.org-upkeep-entry');
    const kinds = await a.page.evaluate(() => [...document.querySelectorAll('.org-upkeep-entry strong')].map(x => [x.querySelector('svg').dataset.i, x.textContent.trim()].join(':')));
    ok('each kind of log entry has its own drawing before its word', kinds.join('|') === 'service:Service|clean:Sensor / lens clean|target:Calibration|done:Check / test|repair:Repair|firmware:Firmware update|warn:Damage|notes:Other', kinds);
    r = await look(a, '.org-upkeep'); ok('…plain, as is the button that removes it', good(r, 'close') && !r.keys.length, r); ok('…and nothing but what there is to say stands between the buttons and the list', !/null|undefined/.test(await a.page.textContent('.org-upkeep'))); await shot(a, 'log');
    await a.page.evaluate(() => [...document.querySelectorAll('.org-upkeep button')].find(x => /Log an entry/.test(x.textContent)).click()); await a.page.waitForSelector('.sheet select');
    const opts = await a.page.evaluate(() => [...document.querySelectorAll('.sheet select option')].map(x => x.textContent)); ok('the choices of a new entry are words alone', opts.includes('Damage') && opts.includes('Repair') && !/\p{Extended_Pictographic}/u.test(opts.join()), opts);
    await shut(a); await shut(a);
    await a.page.evaluate(async () => { const g = await import('./js/org/gear-ops.js'); g.outSheet(O.team, ['g3', 'g5'], '2 items'); }); await a.page.waitForSelector('.org-out-cond'); r = await look(a, '.org-out-cond');
    ok('checking out what is in repair or retired warns for each, in one line', r.i.join() === 'warn,warn' && !r.sym.length && /Studio monitor: .* ·  ?Old light: /.test(await a.page.textContent('.org-out-cond p')), [r, await a.page.textContent('.org-out-cond p')]); await shut(a);

    /* ---- a clash and an import ---- */
    await a.page.evaluate(async () => { await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b1'); }); await a.page.waitForSelector('.org-clash');
    r = await look(a, '.org-clash'); ok('a clash is told with a drawn sign', good(r, 'warn') && / Double-booked$/.test(await a.page.textContent('.org-clash strong')), r); await shot(a, 'clash', '.org-clash');
    await a.page.evaluate(async () => { (await import('./js/org/import.js')).sheet(O.team, 'bookings'); }); await a.page.waitForSelector('#org-imp-file', { state: 'attached' });
    await a.page.setInputFiles('#org-imp-file', { name: 'jobs.csv', mimeType: 'text/csv', buffer: Buffer.from('Title,Date\nPier film,' + day(20) + '\nBad row,someday\n') }); await a.page.waitForSelector('.org-imp-bad');
    r = await look(a, '.org-imp-rows'); ok('a row an import leaves out is marked with a drawn cross and says why', good(r) && r.i.join() === 'close' && (await a.page.textContent('.org-imp-bad .warn')).trim().length > 5, r); await shot(a, 'import', '.org-imp-rows'); await shut(a);

    /* ---- what others are sent is as it was ---- */
    ok('a report of damage in chat keeps the words other builds send', /text: `🛠 Damage reported: /.test(require('fs').readFileSync(path.join(ROOT, 'js/org/upkeep.js'), 'utf8')));
    ok('nothing went wrong on the way', !a.errors.length && !b.errors.length, [...a.errors, ...b.errors]);
  } catch (e) { ok('the spec ran to its end', false, e.stack || String(e)); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
