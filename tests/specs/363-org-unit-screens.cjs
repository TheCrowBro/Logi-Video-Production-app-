// Vdex for Organisations, each shoot day's chat on the screen (B5b, idea 12; design §15.19): under a booking's Chat
// button on its page (the shell's 'booking' hook) and on its call sheet ('callsheet-days') a button for each day's chat
// ("Chat for Day 2, Tue 6 Apr") with its unread count; the booking's row counts its days' unread messages too; a day's
// chat opens with that day's call time, place and weather pinned at its top (from the booking on this device) and
// writes into that day's room; a day taken off the booking keeps its chat to read, not to write in; Who is on each day…
// saves the days' crew; a freelancer's Shared with you card shows only their days. 44px targets; at 320px in Large
// and Extra large text nothing scrolls sideways; both schemes read clearly. Real devices.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(200); } };

async function joinAs(org, b, email, mid) {
  const s = await B.signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === mid) || {};
  await b.page.evaluate(async ([tid, m]) => { const r = await O.space.join({ tid, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const texts = (d, room) => d.page.evaluate(async r => (await O.sync.room(O.team, r)).filter(m => !m.pending).map(m => m.text), room);
const say = (d, room, text) => d.page.evaluate(async ([r, t]) => { await O.outbox.message(O.team, { room: r, text: t }); return O.settle(); }, [room, text]);
const shell = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); });
// The booking's page as the shell draws it (a fresh copy in a box on the page), and its row's unread count.
const page = d => d.page.evaluate(async () => {
  document.querySelectorAll('.t-box').forEach(e => e.remove());
  const box = document.createElement('div'), row = document.createElement('div'); box.className = 't-box'; document.body.append(box);
  const b = O.store.byId('bookings', 'b1'); window.logiHook('booking', box, b, () => {}); window.logiHook('booking-row', row, b);
  await O.wait(() => box.querySelector('.org-unit-day'), 8000).catch(() => {});
  return { days: [...box.querySelectorAll('.org-unit-day')].map(e => ({ text: e.textContent, label: e.getAttribute('aria-label'), h: Math.round(e.getBoundingClientRect().height), room: e.dataset.room })),
    who: !!box.querySelector('.org-unit-who'), stray: /null|undefined/.test((box.querySelector('.org-unit') || {}).textContent || ''), gone: (box.querySelector('.org-unit-gone summary') || {}).textContent || '', row: (row.querySelector('.org-row-n') || {}).textContent || '' };
});

const sideways = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return Math.max(document.documentElement.scrollWidth - innerWidth, s ? s.scrollWidth - s.clientWidth : 0); });
// every button and choice in the given places that is shown and smaller than 44px high
const small = (d, sel) => d.page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('button, select, input:not([type=radio]):not([type=checkbox]), label.org-proj-swatch, label:has(input[type=checkbox])')])
  .filter(e => e.offsetParent !== null).map(e => ({ t: (e.textContent || e.id || e.tagName).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height) })).filter(x => x.h < 44), sel);
// WCAG contrast of an element's text against the first background behind it that is not see-through
const contrast = (d, sel) => d.page.evaluate(sel => {
  const e = document.querySelector(sel); if (!e) return 0;
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  let bg = null; for (let n = e; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) bg = c; }
  bg = bg || rgb(getComputedStyle(document.body).backgroundColor);
  const L = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const a = L(rgb(getComputedStyle(e).color)), b = L(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}, sel);
const closeAll = d => d.page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(r => setTimeout(r, 150)); } });

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser);
    await B.startTeam(org, a, 'ada.uscreen@example.com');
    await B.joinTeam(org, a, b, 'bea.uscreen@example.com', ['bookings', 'crew']);
    await pull(b); await pull(a);
    const DAYS = [{ id: 'd1', date: '2027-04-05' }, { id: 'd2', date: '2027-04-06', crew: ['c2'] }, { id: 'd3', date: '2027-04-07' }];
    await a.page.evaluate(async days => {
      O.store.upsert('crew', { id: 'c1', name: 'Fred Free', role: 'Grip' }); O.store.upsert('crew', { id: 'c2', name: 'Sue Staff', role: 'Camera' });
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET three day shoot', date: '2027-04-05', endDate: '2027-04-07', status: 'Confirmed', crew: ['c1', 'c2'], gear: [], kits: [], unitDays: days,
        venue: { name: 'Pier 4 studio', address: '1 Dock Road' }, callSheet: { generalCall: '07:30', weather: 'Dry, 14°C' } });
      await O.settle();
    }, DAYS);
    await pull(b);
    const R = await a.page.evaluate(() => 'b.' + O.team._.ridKey.get('booking:b1')), D1 = R + '.d1', D2 = R + '.d2', D3 = R + '.d3';
    await shell(a);

    // ---- the booking's page: a button for each day
    let r = await page(a);
    ok('the booking\'s page has a button for each shoot day\'s chat, named by day and date', r.days.length === 3 && /^Chat for Day 1, Mon/.test(r.days[0].text) && /^Chat for Day 2, Tue/.test(r.days[1].text) && /^Chat for Day 3, Wed/.test(r.days[2].text), r);
    ok('…each opening that day\'s own room', r.days.map(d => d.room).join() === [D1, D2, D3].join(), r);
    ok('…each at least 44px high, and the admin may say who is on each day', r.days.every(d => d.h >= 44) && r.who && !r.stray, r);

    // ---- unread: on the day's button and the booking's row
    await say(b, D2, 'TEAM-SECRET day two call moved');
    r = await until(async () => { await pull(a); const p = await page(a); return /1 unread message/.test(p.days[1].label || '') ? p : null; });
    ok('a message in Day 2\'s chat shows as unread on its button (to a screen reader too)', r && r.days[1].text.endsWith('1') && !/unread/.test(r.days[0].label), r);
    ok('…and the booking\'s row counts it', r && r.row === '1', r);

    // ---- open a day: pinned call time, place, weather; write into its room
    r = await a.page.evaluate(async () => {
      document.querySelectorAll('.t-box .org-unit-day')[1].click();
      await O.wait(() => document.querySelector('.org-chat-sheet .org-unit-pin') && document.querySelector('.org-chat-sheet textarea'), 8000);
      const pin = document.querySelector('.org-chat-sheet .org-unit-pin');
      return { pin: pin.textContent, role: pin.getAttribute('role'), room: document.querySelector('.org-chat-sheet .org-chat').dataset.room, title: (document.querySelector('.org-chat-sheet h2, .org-chat-sheet .sheet-title') || {}).textContent || '' };
    });
    ok('Day 2\'s chat opens with that day\'s call time, place and weather pinned at its top', /Call.*07:30/.test(r.pin) && /Pier 4 studio, 1 Dock Road/.test(r.pin) && /Dry, 14°C/.test(r.pin) && r.role === 'note', r);
    ok('…as the thread of Day 2\'s room, titled with the day', r.room === D2 && /Day 2/.test(r.title), r);
    // (review of B5b) a member's booking names its venue by id, as the call sheet reads it; and each day's own first call
    r = await a.page.evaluate(async () => {
      const m = await import(new URL('js/org/unit-ui.js', location.href).href);
      O.store.upsert('venues', { id: 'v1', name: 'TEAM-SECRET Mill', address: '9 Weir Lane\nTown' });
      const b = { id: 'bx', title: 'x', date: '2027-04-05', endDate: '2027-04-07', venueId: 'v1', crew: [], callSheet: { generalCall: '07:30', schedule: [{ time: '06:00', item: 'Kit check' }, { date: '2027-04-06', time: '09:15', item: 'Crew call' }, { date: '2027-04-06', time: '08:45', item: 'Unit call' }] } };
      const t = d => { const el = m.pinOf(b, d); return el ? el.textContent : ''; };
      return { d1: t({ id: 'd1', date: '2027-04-05', n: 1 }), d2: t({ id: 'd2', date: '2027-04-06', n: 2 }), d3: t({ id: 'd3', date: '2027-04-07', n: 3 }) };
    });
    ok('a day\'s pin names the booking\'s venue (by its id, as the call sheet does) and its address', [r.d1, r.d2, r.d3].every(x => /WhereTEAM-SECRET Mill, 9 Weir Lane/.test(x)), r);
    ok('…and each day\'s own first call (Day 2: 08:45), the general call on the first day and where a day has none', /Call07:30/.test(r.d1) && /Call08:45/.test(r.d2) && /Call07:30/.test(r.d3), r);
    await a.page.evaluate(async () => {
      const t = document.querySelector('.org-chat-sheet textarea'); t.value = 'TEAM-SECRET from the day sheet'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.org-chat-sheet .org-send').click(); await O.settle();
    });
    r = await until(async () => { await pull(b); const t = await texts(b, D2); return t.includes('TEAM-SECRET from the day sheet') ? t : null; });
    ok('what is written there goes to Day 2\'s room', !!r, r);
    r = await texts(b, R);
    ok('…and not to the booking\'s chat', !r.includes('TEAM-SECRET from the day sheet'), r);
    await closeAll(a);

    // ---- the call sheet
    r = await a.page.evaluate(async () => { const el = window.logiHook('callsheet-days', O.store.byId('bookings', 'b1')); document.body.append(el); el.classList.add('t-cs'); await O.wait(() => el.querySelector('.org-unit-day'), 8000); const n = el.querySelectorAll('.org-unit-day').length; el.remove(); return n; });
    ok('the call sheet has the days\' chats too', r === 3, r);

    // ---- Who is on each day…
    r = await a.page.evaluate(async () => {
      document.querySelector('.t-box .org-unit-who').click();
      await O.wait(() => document.querySelector('.org-unit-whoform'), 8000);
      const sets = [...document.querySelectorAll('.org-unit-whoday')], h = Math.min(...[...document.querySelectorAll('.org-unit-whobox')].map(e => e.getBoundingClientRect().height));
      const box = sets[2].querySelectorAll('input[type=checkbox]')[1]; box.click();   // Day 3: Sue Staff off
      document.querySelector('.org-unit-whoform [type=submit]').click(); await O.settle();
      return { days: sets.map(s => s.querySelector('legend').textContent), h, saved: O.store.byId('bookings', 'b1').unitDays };
    });
    ok('Who is on each day… has a box for each person on each day, 44px high', r.days.length === 3 && r.h >= 44, r);
    ok('…and Save writes the day\'s crew (a day with everyone names nobody)', r.saved[2].crew && r.saved[2].crew.join() === 'c1' && !r.saved[0].crew && r.saved[1].crew.join() === 'c2', r.saved);

    // ---- a day taken off the booking: kept to read
    await a.page.evaluate(async () => { const b1 = O.store.byId('bookings', 'b1'); O.store.upsert('bookings', { ...b1, endDate: '2027-04-06', unitDays: [b1.unitDays[0], b1.unitDays[1], { ...b1.unitDays[2], gone: 1 }] }); await O.settle(); });
    r = await page(a);
    ok('a day taken off the booking moves under "Days taken off the booking", read only', /Days taken off the booking \(1\)/.test(r.gone) && r.days.length === 3 && /read only/.test(r.days[2].label) && /deleted day/.test(r.days[2].text), r);
    r = await a.page.evaluate(async () => {
      document.querySelector('.t-box .org-unit-gone').open = true; document.querySelectorAll('.t-box .org-unit-day')[2].click();
      await O.wait(() => document.querySelector('.org-chat-sheet .org-chat'), 8000); await new Promise(x => setTimeout(x, 300));
      const t = document.querySelector('.org-chat-sheet textarea'); return { input: !!(t && t.offsetParent && !t.disabled), says: document.querySelector('.org-chat-sheet').textContent };
    });
    ok('…its chat opens to read, with no way to write and the reason said', !r.input && /taken off the booking/.test(r.says), r);
    await closeAll(a);

    // ---- narrow screens, larger text, both schemes
    const wide = {}, tiny = {}, seen = {};
    for (const text of ['large', 'xlarge']) {
      await a.page.setViewportSize({ width: 320, height: 700 }); await a.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
      await page(a); await a.page.evaluate(() => { const b = document.querySelector('.t-box'); b.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg);padding:12px 16px;z-index:50;box-sizing:border-box'; document.querySelector('.t-box .org-unit-gone').open = true; });
      let o = await a.page.evaluate(() => { const b = document.querySelector('.t-box'); return Math.max(document.documentElement.scrollWidth - innerWidth, b.scrollWidth - b.clientWidth); }); if (o > 0) wide[text + ' page'] = o;
      let t = await small(a, '.t-box .org-unit'); if (t.length) tiny[text + ' page'] = t;
      await a.page.evaluate(async () => { document.querySelectorAll('.t-box .org-unit-day')[0].click(); await O.wait(() => document.querySelector('.org-chat-sheet .org-unit-pin'), 8000); });
      o = await sideways(a); if (o > 0) wide[text + ' chat'] = o;
      await closeAll(a);
    }
    ok('at 320px in Large and Extra large text, the days\' chats and a day\'s chat with its pin never scroll sideways, and every button is 44px or more', !Object.keys(wide).length && !Object.keys(tiny).length, { wide, tiny });
    for (const scheme of ['light', 'dark']) {
      await a.page.evaluate(s => { document.documentElement.dataset.scheme = s; }, scheme); await sleep(200);
      await a.page.evaluate(async () => { document.querySelectorAll('.t-box .org-unit-day')[0].click(); await O.wait(() => document.querySelector('.org-chat-sheet .org-unit-pin'), 8000); });
      seen[scheme] = { day: +(await contrast(a, '.t-box .org-unit-day-name')).toFixed(2), pin: +(await contrast(a, '.org-chat-sheet .org-unit-pin dd')).toFixed(2), label: +(await contrast(a, '.org-chat-sheet .org-unit-pin dt')).toFixed(2) };
      await closeAll(a);
    }
    ok('in the light and the dark scheme a day\'s button and its pinned call time, place and weather read clearly (4.5:1 or more)', ['light', 'dark'].every(k => seen[k].day >= 4.5 && seen[k].pin >= 4.5 && seen[k].label >= 4.5), seen);
    await a.page.evaluate(() => { delete document.documentElement.dataset.scheme; delete document.documentElement.dataset.text; document.querySelectorAll('.t-box').forEach(e => e.remove()); });
    await a.page.setViewportSize({ width: 420, height: 860 });

    // ---- the freelancer: only their days, on the Shared with you card
    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.uscreen@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.uscreen@example.com', fi.mid);
    await shell(f);
    await a.page.evaluate(async fm => { await O.team.admin.link(fm, { crew: 'c1' }); await O.settle(); }, fi.mid);
    r = await until(async () => { await pull(a); await pull(f); const c = await f.page.evaluate(() => O.team.sharedChats().map(c => c.room)); return c.includes(D1) ? c : null; });
    await say(b, D1, 'TEAM-SECRET day one for all');
    r = await until(async () => {
      await pull(f);
      return f.page.evaluate(async () => {
        document.querySelectorAll('.t-shared').forEach(e => e.remove());
        const el = document.createElement('div'); el.className = 't-shared'; document.body.append(el);
        (await import('./js/org/roles-ui.js')).sharedCard(el, O.team);
        await O.wait(() => el.querySelector('.org-unit-day'), 5000).catch(() => {});
        const d = [...el.querySelectorAll('.org-unit-day')].map(e => ({ text: e.textContent, label: e.getAttribute('aria-label'), room: e.dataset.room, h: Math.round(e.getBoundingClientRect().height) }));
        if (el.querySelector('.org-unit') && /null|undefined/.test(el.querySelector('.org-unit').textContent)) return { d, stray: true };
        return d.length && /unread/.test(d[0].label || '') ? { d, who: !!el.querySelector('.org-unit-who') } : null;
      });
    });
    ok('the freelancer\'s Shared with you card lists the days that are theirs (Day 1, and Day 3 taken off the booking, to read), with their unread', r && !r.stray && r.d.length === 2 && /^Chat for Day 1/.test(r.d[0].text) && r.d[0].room === D1 && r.d[1].room === D3 && /read only/.test(r.d[1].label), r);
    ok('…44px high, and no Who is on each day for them', r && r.d[0].h >= 44 && !r.who, r);

    // ---- (review of B5b) a booking with shoot days and no list of them (made before B5b, on an older Vdex, from a
    // template): its list is saved the first time its days are shown to one who may change it, so its rooms follow its
    // days from then on, even when an older Vdex later moves its dates
    await a.page.evaluate(async () => { O.store.upsert('bookings', { id: 'b2', title: 'TEAM-SECRET listless shoot', date: '2027-05-03', endDate: '2027-05-05', status: 'Confirmed', crew: [], gear: [], kits: [] }); await O.settle(); });
    r = await a.page.evaluate(async () => {
      document.querySelectorAll('.t-box').forEach(e => e.remove());
      const box = document.createElement('div'); box.className = 't-box'; document.body.append(box);
      window.logiHook('booking', box, O.store.byId('bookings', 'b2'), () => {});
      await O.wait(() => (O.store.byId('bookings', 'b2') || {}).unitDays, 8000).catch(() => {});
      box.remove(); await O.settle();
      const bk = O.store.byId('bookings', 'b2'), U = await import('./js/org/unit.js'), ids = l => (l || []).map(d => d.id + '@' + d.date.slice(5)).join(' ');
      return { saved: ids(bk.unitDays), moved: ids(U.days({ ...bk, date: '2027-05-02' })) };
    });
    ok('a booking with shoot days and no list of them has it saved the first time its days are shown to one who may change it', r.saved === 'd1@05-03 d2@05-04 d3@05-05', r);
    ok('…so an older Vdex moving its start a day earlier leaves each day\'s room with its day (Monday\'s chat stays Monday\'s)', /^d\d{3}@05-02 d1@05-03 d2@05-04 d3@05-05$/.test(r.moved), r);
    r = await until(async () => { await pull(b); return b.page.evaluate(() => { const bk = O.store.byId('bookings', 'b2'); return bk && bk.unitDays ? bk.unitDays.map(d => d.id).join() : null; }); });
    ok('…and the list reaches the team\'s other devices', r === 'd1,d2,d3', r);

    for (const d of [a, b, f]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
