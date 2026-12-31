// Vdex for Organisations, one day of someone's availability set where it stands in the Team page's grid (B4b, idea 2;
// docs/organisations-design.md §15.15): a square opens a small menu of what the day may be, saved at once. By mouse and
// by keyboard, in Week and Month, on a computer and a phone; an admin for anyone, everyone else only for themselves; a day in the middle
// of a longer stretch leaves the rest as it was; time off that needs approval is asked for, and its request withdrawn
// when the day goes. And a person with no name shows their address on one line. Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(120); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
const iso = t => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
const wk = n => { const t = new Date(); t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + n); return iso(t); };
const teamPage = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); await O.wait(() => document.querySelector('.org-avail table')); });
const daysOf = (d, mid) => d.page.evaluate(async mid => { await O.settle(); const A = await import('./js/org/avail.js'), r = A.recordOf(O.team, mid); return r ? (await A.spansOf(O.team, r)).map(s => [s.from, s.to, s.kind, s.part, s.note, s.ask ? 'ask' : ''].join('|')) : []; }, mid);
const cell = (mid, d) => `.org-av-grid [data-fk="av-${mid}-${d}"]`;
const at = d => d.page.evaluate(() => { const e = document.activeElement; return { fk: e.dataset.fk || '', words: e.getAttribute('aria-label') || e.textContent, role: e.getAttribute('role') }; });
const item = words => `.more-menu .more-item:has(.more-name:text-is("${words}"))`;
const closed = d => until(() => d.page.evaluate(() => !document.querySelector('.more-menu')));

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    const am = (await B.startTeam(org, a, 'alexandra.longname-producer@example.com')).mid;
    const bm = await B.joinTeam(org, a, b, 'bea.avd@example.com', ['bookings', 'crew']);
    await until(() => a.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.apprReady; }));
    await pull(b);
    await a.page.setViewportSize({ width: 1280, height: 900 }); await a.page.evaluate(() => { document.documentElement.dataset.scheme = 'dark'; });
    await teamPage(a); await teamPage(b);

    /* ---- the mouse: an admin, anyone's day ---- */
    await sleep(1500); await a.page.locator(cell(bm, wk(2))).scrollIntoViewIfNeeded();
    const top = () => a.page.evaluate(() => Math.round(document.querySelector('.org-avail').getBoundingClientRect().top)), top0 = await top();
    await a.page.click(cell(bm, wk(2)));
    const menu = await a.page.evaluate(() => { const m = document.querySelector('.more-menu'), s = document.querySelector('.org-av-btn[aria-expanded="true"]'); if (!m || !s) return null; const r = m.getBoundingClientRect(), c = s.getBoundingClientRect(); return { name: m.getAttribute('aria-label'), items: [...m.querySelectorAll('.more-name')].map(x => x.textContent), near: Math.min(Math.abs(r.top - c.bottom), Math.abs(c.top - r.bottom)), small: [...m.children].filter(x => x.getBoundingClientRect().height < 44).length }; });
    ok('a day\'s square opens a menu beside it, named with the person and the day, of what the day may be', !!menu && /bea\.avd, .*\d/.test(menu.name) && menu.near < 12 && menu.small === 0 && ['Free', 'Busy', 'Busy in the morning', 'Busy in the afternoon', 'On hold', 'Time off'].every(x => menu.items.includes(x)) && !menu.items.includes('Clear this day'), menu);
    await a.page.click(item('Busy')); await closed(a);
    const one = await until(async () => { const l = await daysOf(a, bm); return l.length === 1 && l[0]; });
    ok('…a choice is saved at once: an admin sets someone else\'s day', one === `${wk(2)}|${wk(2)}|unavailable|||`, one);
    ok('…and the square says so', !!(await until(() => a.page.evaluate(s => /Unavailable/.test(document.querySelector(s).getAttribute('aria-label')), cell(bm, wk(2))))));
    await sleep(1200); ok('…and the grid stays where it was on the screen', Math.abs(await top() - top0) < 5, [top0, await top()]);
    await pull(b);
    ok('…and it comes to the person\'s own device', !!(await until(async () => (await daysOf(b, bm))[0] === one)));

    /* ---- only their own, for a member ---- */
    const seen = await until(() => b.page.evaluate(([am, bm]) => { const rows = [...document.querySelectorAll('.org-av-grid tbody tr')]; const n = r => r.querySelectorAll('button').length; const other = rows.find(r => !r.querySelector(`[data-fk^="av-${bm}-"]`)), sq = other && other.querySelector('.org-av-btn'); return sq && { own: n(rows.find(r => r !== other)), other: n(other), cursor: getComputedStyle(sq).cursor, tag: sq.tagName }; }, [am, bm]));
    ok('a member may choose only their own days: other people\'s squares are no buttons and do not look it', !!seen && seen.own === 7 && seen.other === 0 && seen.cursor !== 'pointer' && seen.tag === 'SPAN', seen);
    const refused = await b.page.evaluate(async ([am, d]) => { const u = await import('./js/org/avail-ui.js'); try { await u.setDay(O.team, am, d, 'unavailable'); return ''; } catch (e) { return e.message; } }, [am, wk(1)]);
    ok('…and setting another\'s is refused', /Only an admin/.test(refused), refused);

    /* ---- the keyboard ---- */
    await b.page.focus(cell(bm, wk(3)));
    const page0 = await b.page.evaluate(() => location.hash + document.querySelector('.org-avail').isConnected);
    await b.page.keyboard.press('ArrowRight'); const right = await at(b);
    await b.page.keyboard.press('Home'); const home = await at(b); await b.page.keyboard.press('ArrowLeft'); const edge = await at(b);
    ok('the arrow keys and Home move from day to day, and never turn the page', right.fk === `av-${bm}-${wk(4)}` && home.fk === `av-${bm}-${wk(0)}` && edge.fk === home.fk && page0 === await b.page.evaluate(() => location.hash + document.querySelector('.org-avail').isConnected), { right, home, edge });
    await b.page.keyboard.press('Enter'); const first = await at(b);
    await b.page.keyboard.press('Escape'); const esc = await at(b);
    ok('Enter opens the menu with the focus in it; Escape closes it, nothing saved, back on the square', first.role === 'menuitemradio' && esc.fk === home.fk && (await closed(b)) && (await daysOf(b, bm)).length === 1, { first, esc });
    await b.page.keyboard.press('Enter'); for (let i = 0; i < 2; i++) await b.page.keyboard.press('ArrowDown'); await b.page.keyboard.press('Enter');
    const am1 = await until(async () => (await daysOf(b, bm)).includes(`${wk(0)}|${wk(0)}|unavailable|am||`));
    const kept = await until(async () => { const f = await at(b); return f.fk === home.fk && /Morning|morning/.test(f.words) && f; });
    ok('…arrows and Enter choose Busy in the morning, and the focus stays on the square, whose name now says it', am1 && !!kept, await at(b));
    await b.page.keyboard.press('Enter'); const now = await b.page.evaluate(() => [document.activeElement.getAttribute('aria-checked'), document.activeElement.textContent].join());
    ok('…opened again, the menu starts on what the day is', /^true,.*Busy in the morning/.test(now), now);
    await b.page.keyboard.press('Escape');

    /* ---- a day in the middle of a longer stretch ---- */
    await b.page.evaluate(async ([mid, f, t]) => { const A = await import('./js/org/avail.js'); await A.save(O.team, mid, [{ from: f, to: t, kind: 'hold', note: 'TEAM-SECRET pencil' }]); await O.settle(); }, [bm, wk(1), wk(5)]);
    await until(() => b.page.evaluate(s => /On hold/.test(document.querySelector(s).getAttribute('aria-label')), cell(bm, wk(3))));
    await b.page.click(cell(bm, wk(3))); await b.page.click(item('Free'));
    const cut = await until(async () => { const l = await daysOf(b, bm); return l.length === 3 && l; });
    ok('a day changed inside a longer stretch leaves the days on either side as they were, note and all', !!cut && cut.join() === [`${wk(1)}|${wk(2)}|hold||TEAM-SECRET pencil|`, `${wk(3)}|${wk(3)}|available|||`, `${wk(4)}|${wk(5)}|hold||TEAM-SECRET pencil|`].join(), cut);
    await until(() => b.page.evaluate(s => /Available/.test(document.querySelector(s).getAttribute('aria-label')), cell(bm, wk(3))));
    await b.page.click(cell(bm, wk(3))); await b.page.click(item('Clear this day'));
    ok('…and Clear this day leaves nothing said', !!(await until(async () => (await daysOf(b, bm)).length === 2 && b.page.evaluate(s => /Nothing said/.test(document.querySelector(s).getAttribute('aria-label')), cell(bm, wk(3))))));
    // two quick choices, and the grid drawn again under an open menu
    await b.page.evaluate(async ([mid, x, y]) => { const u = await import('./js/org/avail-ui.js'); await Promise.all([u.setDay(O.team, mid, x, 'available'), u.setDay(O.team, mid, y, 'available')]); }, [bm, wk(0), wk(6)]);
    ok('two choices made at once are both kept', (await daysOf(b, bm)).filter(x => /available/.test(x)).length === 2, await daysOf(b, bm));
    await sleep(500); await b.page.click(cell(bm, wk(3))); await b.page.evaluate(() => { O.store.update(d => { d.crew.push({ id: 'cx', name: 'Sam', updatedAt: Date.now() }); }); }); await pull(b); await sleep(700);
    ok('a sync while the menu is open does not take it away', await b.page.evaluate(() => !!document.querySelector('.more-menu')));
    await b.page.keyboard.press('Escape');

    /* ---- time off that needs approval ---- */
    await a.page.click('[data-appr-settings]'); await a.page.waitForSelector('.org-appr-settings');
    await a.page.evaluate(() => { const l = [...document.querySelectorAll('.org-appr-settings label')].find(x => /time off/i.test(x.textContent)); l.click(); const s = [...document.querySelectorAll('.org-appr-settings button')].find(x => /save/i.test(x.textContent)); if (s) s.click(); });
    await until(() => a.page.evaluate(async () => { await O.settle(); return O.team.pending().n === 0; })); await pull(b);
    await b.page.evaluate(async () => { O.P = await import('./js/org/approvals.js'); });
    await until(() => b.page.evaluate(() => O.P.needs(O.team, 'timeoff')));
    await sleep(500); await b.page.click(cell(bm, wk(3)));
    const says = await b.page.textContent(item('Time off')).catch(e => e.message);
    await b.page.click(item('Time off'));
    const asked = await until(() => b.page.evaluate(async ([mid, d]) => { await O.settle(); const A = await import('./js/org/avail.js'), s = A.recordOf(O.team, mid).days.find(x => x.from === d); await O.P.refresh(O.team); return s && s.ask && !s.busy && O.P.stateNow(s.ask) === 'waiting' && s.ask; }, [bm, wk(3)]));
    ok('time off that needs approval says so in the menu, and is asked for, not yet busy', /Asks for approval/.test(says) && !!asked, { says, asked });
    ok('…its square says it waits', !!(await until(() => b.page.evaluate(s => { const c = document.querySelector(s); return /waiting for approval/.test(c.getAttribute('aria-label')) && !!c.querySelector('svg[data-i="help"]'); }, cell(bm, wk(3))))));
    await sleep(500); await b.page.click(cell(bm, wk(3))); await b.page.click(item('Clear this day'));
    ok('…and clearing the day withdraws the request', !!(await until(() => b.page.evaluate(async id => { await O.P.refresh(O.team); return O.P.stateNow(id) === 'withdrawn'; }, asked))));
    // a longer request with a day taken out of the middle: the approver is told every day that is left
    const words = await b.page.evaluate(async ([mid, f, m, t]) => {
      const A = await import('./js/org/avail.js'), u = await import('./js/org/avail-ui.js');
      await A.save(O.team, mid, await O.P.offAsks(O.team, mid, [{ id: A.newId(), from: f, to: t, kind: 'off', part: '', note: '' }]));
      await O.P.refresh(O.team); await u.setDay(O.team, mid, m, 'available'); await O.P.refresh(O.team);
      const r = A.recordOf(O.team, mid), q = O.P.byId(r.days.find(x => x.ask).ask); return { n: new Set(r.days.filter(x => x.ask).map(x => x.ask)).size, state: O.P.stateNow(q.id), words: O.P.aboutWords(O.team, q) };
    }, [bm, wk(1), wk(3), wk(5)]);
    ok('a day taken out of a longer request leaves one request, which names both parts', words.n === 1 && words.state === 'waiting' && words.words.split(' – ').length === 3, words);
    await b.page.evaluate(() => O.settle()); await pull(a);
    await sleep(500); await a.page.click(cell(bm, wk(6))); await a.page.click(item('Time off'));
    ok('an admin marking someone\'s time off decides it as they mark it', !!(await until(async () => (await daysOf(a, bm)).some(x => x === `${wk(6)}|${wk(6)}|off|||`))), await daysOf(a, bm));

    // …and stays decided: the person setting another of their days does not turn it into a request, nor does saving the sheet
    await pull(b); await b.page.evaluate(async ([mid, d]) => { const u = await import('./js/org/avail-ui.js'); await u.setDay(O.team, mid, d, 'unavailable'); }, [bm, wk(0)]);
    const stays = async () => (await daysOf(b, bm)).includes(`${wk(6)}|${wk(6)}|off|||`);
    const afterDay = await stays(); await b.page.click('[data-av-mine]'); await b.page.click('[data-av-save]'); await until(() => b.page.evaluate(() => !document.querySelector('.sheet')));
    ok('…and what an admin decided stays decided when the person sets another day, or saves My days', afterDay && await stays(), [afterDay, await daysOf(b, bm)]);
    const quick = await b.page.evaluate(async ([mid, d]) => {
      const A = await import('./js/org/avail.js'), u = await import('./js/org/avail-ui.js');
      await u.setDay(O.team, mid, d, ''); const p = u.setDay(O.team, mid, d, 'off'), q = u.setDay(O.team, mid, d, ''); await p; const had = O.P.list().filter(x => x.mid === mid).pop().id; await q; await O.P.refresh(O.team); return O.P.stateNow(had);
    }, [bm, wk(0)]);
    ok('time off asked for and cleared at once leaves no request waiting', quick === 'withdrawn', quick);

    /* ---- the person (offline) and an admin at once ---- */
    await a.page.evaluate(async mid => { const A = await import('./js/org/avail.js'); await A.save(O.team, mid, []); await O.settle(); }, bm); await pull(b); await sleep(500);
    await b.ctx.setOffline(true); await b.page.click(cell(bm, wk(5))); await b.page.click(item('Free')); await until(async () => (await b.page.evaluate(() => O.team.pending().n)) > 0);
    await a.page.evaluate(async ([mid, d]) => { const u = await import('./js/org/avail-ui.js'); await u.setDay(O.team, mid, d, 'unavailable'); await O.settle(); }, [bm, wk(6)]);
    await b.ctx.setOffline(false); await pull(b); await sleep(500);
    await b.page.click(cell(bm, wk(0))); await b.page.click(item('Busy'));
    const both = await until(async () => { const l = await daysOf(b, bm); return l.length === 3 && l; });
    ok('days set offline by the person and by an admin meanwhile are all kept, and the next choice is still saved at once', !!both && both.map(x => x.split('|')[2]).join() === 'unavailable,available,unavailable' && await b.page.evaluate(() => !document.querySelector('.sheet')), await daysOf(b, bm));
    await b.page.click('[data-av-mine]'); const sheetWords = await b.page.textContent('.org-av-sheet'); await b.page.keyboard.press('Escape'); await until(() => b.page.evaluate(() => !document.querySelector('.sheet')));
    ok('My days has no stray word in it', !/null|undefined/.test(sheetWords), sheetWords);

    /* ---- days too long ago to be kept ---- */
    const old = await b.page.evaluate(async mid => { const A = await import('./js/org/avail.js'), u = await import('./js/org/avail-ui.js'); try { await u.setDay(O.team, mid, A.addDays(A.today(), -61), 'unavailable'); return 'said saved'; } catch (e) { return e.message; } }, bm);
    for (let i = 0; i < 10; i++) { const was = await b.page.textContent('.org-av-when'); await b.page.click('[aria-label="Previous week"]'); await until(async () => await b.page.textContent('.org-av-when') !== was); }
    const oldSquares = await b.page.evaluate(() => document.querySelectorAll('button.org-av-btn').length);
    ok('a day too long ago to be kept is never said to be saved, and its square is no button', /60 days/.test(old) && oldSquares === 0, { old, oldSquares });

    /* ---- the name ---- */
    const name = await a.page.evaluate(am => { const row = document.querySelector(`[data-fk^="av-${am}-"]`).closest('tr'), n = row.querySelector('.org-av-name'), r = document.createRange(); r.selectNodeContents(n); return { lines: new Set([...r.getClientRects()].map(x => Math.round(x.top))).size, title: n.title, text: n.textContent }; }, am);
    ok('someone with no name shows their address on one line, whole in its title', name.lines === 1 && name.title === name.text && /@/.test(name.text), name);

    /* ---- a phone, in Month ---- */
    await a.page.setViewportSize({ width: 375, height: 740 }); await sleep(300);
    await a.page.click('.org-avail [aria-pressed="false"]');
    await until(() => a.page.evaluate(() => document.querySelectorAll('.org-av-grid thead th').length >= 29));
    const phone = await a.page.evaluate(am => { const n = document.querySelector(`[data-fk^="av-${am}-"]`).closest('tr').querySelector('.org-av-name'); return { cut: n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis', side: document.documentElement.scrollWidth - innerWidth }; }, am);
    ok('at 375px the address ends in … and the page never scrolls sideways', phone.cut && phone.side <= 0, phone);
    await a.page.focus('button.org-av-btn[tabindex="0"]'); await a.page.keyboard.press('End');
    const under = []; for (let i = 0; i < 28; i++) { await a.page.keyboard.press('ArrowLeft'); const u = await a.page.evaluate(() => { const e = document.activeElement, th = e.closest('tr').querySelector('th'); return e.getBoundingClientRect().left < th.getBoundingClientRect().right - 2 ? e.dataset.fk.slice(-2) : ''; }); if (u) under.push(u); }
    ok('the arrow keys bring each day whole into sight, never half under the names', !under.length, under);
    const last = await a.page.evaluate(mid => { const l = [...document.querySelectorAll(`[data-fk^="av-${mid}-"]`)]; return l[l.length - 1].dataset.fk.slice(-10); }, am);
    await a.page.locator(cell(am, last)).scrollIntoViewIfNeeded();
    const scrolled = await a.page.evaluate(() => document.querySelector('.org-av-wrap').scrollLeft);
    await a.page.click(cell(am, last));
    const fits = await a.page.evaluate(() => { const r = document.querySelector('.more-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
    await a.page.click(item('Busy in the afternoon'));
    const month = await until(async () => (await daysOf(a, am)).includes(`${last}|${last}|unavailable|pm||`));
    await until(() => a.page.evaluate(s => /Afternoon|afternoon/.test(document.querySelector(s).getAttribute('aria-label')), cell(am, last)));
    ok('in Month the last day opens its menu whole on a phone, and is saved, the days still scrolled where they were', fits && month && scrolled > 0 && Math.abs(scrolled - await a.page.evaluate(() => document.querySelector('.org-av-wrap').scrollLeft)) < 3, { fits, month, scrolled });
    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    await browser.close();
    if (org) await org.stop();
  }
})();
