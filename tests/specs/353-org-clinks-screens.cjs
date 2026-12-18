// Vdex for Organisations, client share links on screen (B5a, idea 18; docs/organisations-design.md §15.18): a booking's
// page has Client links for an admin or a member with Bookings; its sheet makes one, ticking what it shows (Money only
// offered to someone who holds Money), with a warning to tick; the link it gives opens in a browser with no Vdex; the
// Team page's card lists every live link (who, what, when it ends, how often opened); an admin revokes another's; a link
// kept up to date is written again by its maker's device when the booking changes; removing someone says how many links
// they made, that they stay open, and offers to revoke them; a link whose maker was removed stays, shown as theirs, no
// longer in the team, frozen; every control labelled and in reach.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const tap = (d, text) => d.page.evaluate(t => { const s = [...document.querySelectorAll('.sheet')].pop(); const b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; }, text);
const say = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); const p = s && s.querySelector('.org-say'); return p ? p.textContent : ''; });

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    for (const d of [a, b]) d.page.on('dialog', x => x.accept());
    await B.startTeam(org, a, 'ada.clui@example.com');
    await B.joinTeam(org, a, b, 'bea.clui@example.com', ['bookings', 'crew']);
    await a.page.evaluate(async () => { const T0 = Date.now(); O.store.update(d => { d.bookings.push({ id: 'ub1', title: 'Harbour promo', client: 'Acme', date: '2031-04-02', start: '09:00', end: '17:00', address: 'Pier 4', status: 'Confirmed', updatedAt: T0 }); }); await O.settle(); });
    await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); return !!O.store.byId('bookings', 'ub1') && !!O.team._.ridKey.get('booking:ub1'); }), 15000);
    await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('ub1'); });
    const btn = await until(() => b.page.evaluate(() => { const x = document.querySelector('.org-clink-btn'); return x ? x.textContent : null; }));
    ok('a member with Bookings has Client links on the booking\'s page', btn === 'Client links', btn);
    await b.page.click('.org-clink-btn');
    await until(() => b.page.evaluate(() => !!document.querySelector('[data-clink-new]:not([disabled])')));
    const none = await b.page.evaluate(() => [...document.querySelectorAll('.sheet')].pop().innerText);
    ok('its sheet says what a client link is, and that there is none yet', /outside the team/.test(none) && /No live client links/.test(none), none);
    await b.page.click('[data-clink-new]'); await b.page.waitForSelector('#org-clink-sure');
    const form = await b.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return { boxes: [...s.querySelectorAll('input, select')].map(i => i.id + ':' + !!s.querySelector(`label[for="${i.id}"]`)), money: !!s.querySelector('#org-clink-p-money'), text: s.innerText, small: [...s.querySelectorAll('button')].filter(x => !x.hidden && x.getBoundingClientRect().height < 44).map(x => x.textContent) }; });
    ok('every choice is labelled; no Money for a member who does not hold it', form.boxes.length > 8 && form.boxes.every(x => x.endsWith(':true')) && !form.money, form);
    ok('it warns that anyone with the link can read it, and that the team is responsible for whom it is shared with', /Anyone who has the link/.test(form.text) && /responsible/.test(form.text) && /Never anyone’s pay rate/.test(form.text), form.text);
    ok('its buttons are at least 44px tall', form.small.length === 0, form.small);
    await b.page.check('#org-clink-keep');
    await tap(b, 'Make link');
    ok('…and it is not made until they tick that they understand', /Tick that you understand/.test(await until(() => say(b), 3000)));
    await b.page.check('#org-clink-sure'); await tap(b, 'Make link');
    const addr = await until(() => b.page.evaluate(() => { const i = document.querySelector('#org-clink-addr'); return i ? i.value : null; }), 20000);
    ok('made: the link to copy', /client\.html#t_/.test(addr || ''), addr);
    ok('this device remembers only that it keeps a link up to date', await b.page.evaluate(() => localStorage.getItem('vdex-org-clinks:' + O.team.tid) === '1'));
    const ctx = await browser.newContext(), c = await ctx.newPage(); await c.goto(addr);
    const text = await until(() => c.evaluate(() => { const p = document.querySelector('.paper'); return p ? p.innerText : null; }));
    ok('it opens in a browser with no Vdex: what was ticked', /Harbour promo/.test(text || '') && /Pier 4/.test(text || ''), text);

    /* ---- the Team page ---- */
    await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const cardText = await until(() => a.page.evaluate(() => { const x = document.querySelector('.org-clinks'); return x && x.querySelector('[data-clink]') ? x.innerText : null; }));
    ok('the Team page lists the team\'s live links: the booking, who made it, what it shows, when it ends, how often opened', /Harbour promo/.test(cardText || '') && /TEAM-SECRET bea/.test(cardText || '') && /Shows:/.test(cardText || '') && /ends/.test(cardText || '') && /opened 1 time/.test(cardText || ''), cardText);

    /* ---- kept up to date ---- */
    // (no watcher started by hand: the shell starts one as soon as the link is made with Keep ticked, in this session)
    await b.page.evaluate(async () => { O.store.update(d => { const x = d.bookings.find(y => y.id === 'ub1'); x.address = 'Pier 9'; x.updatedAt = Date.now(); }); await O.settle(); });
    const kept = await until(async () => { const p = await ctx.newPage(); await p.goto(addr); const t = await until(() => p.evaluate(() => { const x = document.querySelector('.paper'); return x ? x.innerText : null; }), 5000); await p.close(); return /Pier 9/.test(t || '') ? t : null; }, 30000);
    ok('kept up to date: when the booking changes, the maker\'s device writes it again at the same address', !!kept, kept);
    const other = await b.page.evaluate(async () => { const M = await import('./js/org/clinks.js'); localStorage.removeItem('vdex-org-clinks:' + O.team.tid); const r = await M.list(O.team); const m = await M.openMeta(O.team, r.links.find(l => l.mk)); return { keep: !!(m && m.keep), flag: localStorage.getItem('vdex-org-clinks:' + O.team.tid) }; });
    ok('…and a device of the maker\'s that opens a link kept up to date remembers to keep it so', other.keep && other.flag === '1', other);

    /* ---- an admin revokes another's ---- */
    await a.page.evaluate(() => window.logiGo('team'));
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-clinks [data-clink-revoke]')));
    await a.page.click('.org-clinks [data-clink-revoke]');
    const gone = await until(() => a.page.evaluate(() => { const x = document.querySelector('.org-clinks'); return x && !x.querySelector('[data-clink]') ? x.innerText : null; }));
    ok('an admin revokes a member\'s link from the Team page', !!gone, gone);
    const after = await ctx.newPage(); await after.goto(addr);
    ok('…and it stops at once', !!await until(() => after.evaluate(() => /has ended/.test(document.body.innerText))));
    /* ---- its maker no longer in the team: the link stays, frozen ---- */
    const K2 = await b.page.evaluate(async () => { const M = await import('./js/org/clinks.js'), store = await import('./js/store.js'); const r = await M.make(O.team, store.db, store.byId('bookings', 'ub1'), { parts: ['schedule', 'location'], days: 30, passcode: '', keep: false, files: [] }); return { address: M.addressOf(new URL('./', location.href).href, r.meta, O.team.tid), mid: O.team.me.mid }; });
    await b.page.evaluate(async () => { const M = await import('./js/org/clinks.js'), store = await import('./js/store.js'); await M.make(O.team, store.db, store.byId('bookings', 'ub1'), { parts: ['schedule'], days: 30, passcode: '', keep: false, files: [] }); });
    // Before they are removed, the admin is told: their links stay open, and the person still has their addresses.
    const told = {};
    for (const k of ['remove', 'handover']) {
      await a.page.evaluate(async ([mid, k]) => { if (k === 'remove') await (await import('./js/org/members.js')).removeMember(O.team, mid); else (await import('./js/org/offboard.js')).handOverSheet(O.team, mid, null); }, [K2.mid, k]);
      told[k] = await until(() => a.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(), x = s && s.querySelector('.org-clink-depart:not([hidden])'); const box = x && x.querySelector('input[type=checkbox]'); return x ? { text: x.innerText, box: !!box && !box.checked && !!s.querySelector(`label[for="${box.id}"]`) } : null; }));
      await tap(a, k === 'remove' ? 'Keep them' : 'Cancel');
    }
    ok('removing someone who made client links (Remove, and Remove and hand over): the admin is told how many, that they stay open and that the person still has their addresses, with a choice to revoke them too', ['remove', 'handover'].every(k => told[k] && /made 2 client links/.test(told[k].text) && /stay open until they end/.test(told[k].text) && /still has their addresses/.test(told[k].text) && /Revoke them too/.test(told[k].text) && told[k].box), told);
    await a.page.evaluate(async mid => { await O.team.admin.remove(mid); await O.settle(); }, K2.mid);
    await a.page.evaluate(async () => { await window.logiGo('bookings'); await window.logiGo('team'); });
    const frozen = await until(() => a.page.evaluate(() => { const x = document.querySelector('.org-clinks [data-clink]'); return x && /no longer in the team/.test(x.innerText) ? { text: x.innerText, revoke: !!x.querySelector('[data-clink-revoke]'), label: (x.querySelector('[data-clink-revoke]') || {}).ariaLabel || x.querySelector('[data-clink-revoke]')?.getAttribute('aria-label'), update: !!x.querySelector('[data-clink-update]') } : null; }));
    ok('its maker removed: the Team page still lists the link, as made by them, no longer in the team, frozen; an admin can revoke it', !!frozen && /Made by TEAM-SECRET bea[^\n]*, no longer in the team/.test(frozen.text) && /Frozen/.test(frozen.text) && frozen.revoke && !frozen.update && /no longer in the team/.test(frozen.label || ''), frozen);
    const still = await ctx.newPage(); await still.goto(K2.address);
    ok('…and it still opens for whoever has it, until it ends', !!await until(() => still.evaluate(() => { const p = document.querySelector('.paper'); return p && /Harbour promo/.test(p.innerText); })));
    const revoked = await a.page.evaluate(async mid => { const U = await import('./js/org/clinks-ui.js'), M = await import('./js/org/clinks.js'); const n = U.departNote(O.team, mid, 'Bea'); await n.ready; n.el.querySelector('input[type=checkbox]').checked = true; const done = await n.after(); return { done, left: (await M.list(O.team)).links.filter(l => l.mid === mid).length }; }, K2.mid);
    const words = await a.page.evaluate(async () => { const U = await import('./js/org/clinks-ui.js'), T = { me: { mid: 'm_me', role: 'member' }, member: () => null }, A = { ...T, me: { mid: 'm_me', role: 'admin' } }, full = why => ({ code: 'links-full', body: { why } });
      return { nameless: U.madeBy(T, { mid: 'm_x', gone: true }), member: [U.sayErr(full('booking'), T), U.sayErr(full('team'), T)], admin: [U.sayErr(full('booking'), A), U.sayErr(full('team'), A)] }; });
    ok('a departed maker with no name known: "Made by someone no longer in the team"', words.nameless === 'Made by someone no longer in the team', words);
    ok('…and the frozen line says every way it ends: its end, its booking deleted or archived, or an admin revoking it', /until it ends, its booking is deleted or archived, or an admin revokes it/.test(frozen.text), frozen.text);
    ok('links full: a member (who sees only their own links) is told to ask an admin; an admin, to revoke one', words.member.every(w => /ask an admin to revoke one/.test(w)) && words.admin.every(w => /revoke one first/.test(w) && !/ask an admin/.test(w)), words);
    ok('…"Revoke them too" ticked: every link they made is revoked', revoked.done === 2 && revoked.left === 0, revoked);
    await ctx.close();
    ok('no page errors', a.errors.length === 0 && b.errors.length === 0, [...a.errors, ...b.errors]);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
    await browser.close();
  }
})();
