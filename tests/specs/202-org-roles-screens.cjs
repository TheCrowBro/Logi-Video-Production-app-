// Vdex for Organisations, freelancers and guests on real devices (B2, idea 4; design §13.6, §13.7): the admin picks the
// role when inviting and changes it later; roles are given only once every device of the team reads them; a
// freelancer's device holds no page and sees only the bookings their crew card is on, shared by the admin's device; a
// guest sees the pages given and nothing else. Real devices (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(150); } };

// Joins `b` to the team of `a` under an invitation already made (`mid`).
async function joinAs(org, b, email, mid) {
  const s = await B.signIn(org, b, email, 'join'), i = s.invitations.find(x => x.mid === mid) || {};
  await b.page.evaluate(async ([tid, m]) => { const r = await O.space.join({ tid, mid: m }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
}
const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 300)); await O.team._.run(() => {}); });

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), f = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.rolesui@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.rolesui@example.com', ['bookings', 'crew']);
    await pull(b); await pull(a);

    // ---- the gate: every device reads roles
    let r = await until(() => a.page.evaluate(() => O.team.rolesReady), 15000);
    ok('once every device of the team has said it reads them, roles may be given', r === true);
    r = await a.page.evaluate(async bm => {
      const x = O.team._, did = Object.keys(x.state.members[bm].devices)[0], d = x.devs.get(did), was = d.reads; d.reads = 1; // (as an older Vdex says)
      const ready = O.team.rolesReady; let code = null;
      try { await O.team.admin.invite({ email: 'nobody.rolesui@example.com', pages: [], role: 'freelancer' }); } catch (e) { code = e.code; }
      d.reads = was; return { ready, code };
    }, bmid);
    ok('…a device on an older Vdex holds them back: no freelancer or guest is invited (roles), and nothing is written', r.ready === false && r.code === 'roles', r);

    // ---- the invitation screen offers the role
    r = await a.page.evaluate(async () => { const M = await import('./js/org/members.js'); M.inviteSheet(O.team); await new Promise(res => setTimeout(res, 50)); const sel = document.querySelector('#org-invite-role'); const out = sel ? [...sel.options].map(o => o.value) : null; document.querySelector('.sheet .btn.ghost, .sheet [data-close]') && 0; return out; });
    ok('the invitation screen asks for the role: member, freelancer or guest', JSON.stringify(r) === '["member","freelancer","guest"]', r);
    await a.page.keyboard.press('Escape');

    // ---- a freelancer
    await a.page.evaluate(async () => {
      O.store.upsert('crew', { id: 'c1', name: 'Fred Free', role: 'Gaffer', phone: '0799 TEAM-PHONE', rate: 400 });
      O.store.upsert('bookings', { id: 'b1', title: 'TEAM-SECRET crewed job', date: O.store.db ? '2027-02-01' : '2027-02-01', status: 'Confirmed', crew: ['c1'], gear: [], kits: [], notes: 'meet at the gate' });
      O.store.upsert('bookings', { id: 'b2', title: 'TEAM-SECRET other job', date: '2027-02-03', status: 'Confirmed', crew: [], gear: [], kits: [] });
      await O.settle();
    });
    const fi = await a.page.evaluate(() => O.team.admin.invite({ email: 'fred.rolesui@example.com', name: 'Fred', pages: [], role: 'freelancer' }));
    await joinAs(org, f, 'fred.rolesui@example.com', fi.mid);
    await a.page.evaluate(async m => { await O.team.admin.link(m, { crew: 'c1' }); await O.settle(); }, fi.mid);
    r = await f.page.evaluate(() => ({ role: O.team.me.role, pages: O.team.me.pages, ring: Object.keys(O.team._.ring), books: O.team.db.bookings.length, crew: O.team.db.crew.length, can: O.team.can('bookings') }));
    ok('the freelancer\'s device holds no key, no booking and no person of the team', r.role === 'freelancer' && r.ring.length === 0 && r.books === 0 && r.crew === 0 && r.can === false, r);
    await pull(a); await pull(f);
    r = await until(async () => { await pull(a); await pull(f); const s = await f.page.evaluate(() => O.team.shared()); return s.length ? s : null; }, 20000);
    ok('the admin\'s device shares the booking the freelancer\'s crew card is on, and only that one', r && r.length === 1 && r[0].title === 'TEAM-SECRET crewed job' && r[0].notes === 'meet at the gate' && r[0].crew[0].name === 'Fred Free', r);
    ok('…with no money, rate or phone', r && !/400|TEAM-PHONE|rate/.test(JSON.stringify(r)), r);
    r = await f.page.evaluate(async () => { const R = await import('./js/org/roles-ui.js'); const el = document.createElement('div'); document.body.append(el); R.sharedCard(el, O.team); return el.textContent; });
    ok('their Team page shows it under Shared with you', /Shared with you/.test(r) && /TEAM-SECRET crewed job/.test(r) && /Fred Free \(Gaffer\)/.test(r) && !/other job/.test(r), r);
    // taken off the booking: the share goes
    await a.page.evaluate(async () => { const b1 = O.team.db.bookings.find(x => x.id === 'b1'); O.store.upsert('bookings', { ...b1, crew: [] }); await O.settle(); });
    r = await until(async () => { await pull(a); await pull(f); const s = await f.page.evaluate(() => O.team.shared()); return s.length === 0 ? 'gone' : null; }, 20000);
    ok('taken off the booking\'s crew, the freelancer no longer sees it', r === 'gone', r);
    // the admin's Role and sharing sheet opens with the crew card and the bookings picked, and saving keeps them
    await a.page.evaluate(async m => { await O.team.admin.link(m, { crew: 'c1', shares: ['b2'] }); await O.settle(); await O.sync.pull(O.team, { why: 'test' }); await O.settle(); }, fi.mid);
    r = await a.page.evaluate(async m => {
      const R = await import('./js/org/roles-ui.js'), mm = O.team.member(m); R.roleSheet(O.team, m); await new Promise(res => setTimeout(res, 50));
      const card = document.querySelector('#org-rs-crew'), b2 = document.querySelector('#org-rs-b-b2'), b1 = document.querySelector('#org-rs-b-b1');
      return { crew: mm.crew || '', shares: mm.shares || null, card: card && card.value, b2: !!(b2 && b2.checked), b1: !!(b1 && b1.checked) };
    }, fi.mid);
    ok('Role and sharing opens with the freelancer\'s saved crew card and the bookings shared with them', r.crew === 'c1' && JSON.stringify(r.shares) === '["b2"]' && r.card === 'c1' && r.b2 && !r.b1, r);
    await a.page.click('.sheet button.btn.primary:has-text("Save")');
    r = await until(() => a.page.evaluate(async m => { if (document.querySelector('.sheet')) return null; await O.settle(); const { bodyOf } = await import('./js/org/act.js'), d = bodyOf(O.team._, 'dir:' + m) || {}; return { crew: d.crew, shares: d.shares }; }, fi.mid), 10000);
    ok('…and saving it unchanged keeps them (nothing wiped)', r && r.crew === 'c1' && JSON.stringify(r.shares) === '["b2"]', r);

    // ---- a guest with one page
    await a.page.evaluate(async () => { O.store.upsert('gear', { id: 'g1', name: 'TEAM-SECRET camera', qty: 1 }); await O.settle(); });
    await org.hooks({ maySeat: 'seats' }); // every seat used: a guest takes none, so the guest is invited all the same
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gus.rolesui@example.com', name: 'Gus', pages: ['gear', 'money'], role: 'guest', days: 3 }).catch(e => ({ err: e.code || e.message })));
    await org.hooks({ reset: true });
    ok('with every seat used, the admin still invites a guest', !!gi.mid, gi);
    await joinAs(org, g, 'gus.rolesui@example.com', gi.mid);
    await pull(g);
    r = await g.page.evaluate(() => ({ role: O.team.me.role, ring: Object.keys(O.team._.ring).sort(), gear: O.team.db.gear.map(x => x.name), books: O.team.db.bookings.length, until: O.team.state.members[O.team.me.mid].until }));
    ok('the guest holds the page given (never Money), sees its records and nothing else, until a day', r.role === 'guest' && JSON.stringify(r.ring) === '["gear"]' && r.gear.join() === 'TEAM-SECRET camera' && r.books === 0 && r.until > Date.now() + 2 * 86400e3 && r.until < Date.now() + 3 * 86400e3 + 1, r);
    r = await g.page.evaluate(() => { try { O.team._.team || 0; const x = O.team; let code = null; try { x.admin && 0; O.store.upsert('gear', { id: 'g1', name: 'changed by the guest', qty: 1 }); } catch (e) { code = e.code || e.message; } return { code, can: x.can('edit') }; } catch (e) { return { err: e.message }; } });
    await sleep(500);
    const still = await a.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); return O.team.db.gear.find(x => x.id === 'g1').name; });
    ok('a change the guest tries never reaches the team', still === 'TEAM-SECRET camera', { r, still });

    // ---- the admin changes a member's role
    r = await a.page.evaluate(async bm => { const R = await import('./js/org/roles-ui.js'); R.roleSheet(O.team, bm); await new Promise(res => setTimeout(res, 50)); return !!document.querySelector('#org-rs-role'); }, bmid);
    ok('the admin opens Role and sharing for a member', r === true);
    await a.page.selectOption('#org-rs-role', 'freelancer');
    await a.page.click('.sheet button.btn.primary:has-text("Save")');
    r = await until(() => a.page.evaluate(bm => (O.team.member(bm).role === 'freelancer' && document.querySelector('.sheet [role=status]') && /freelancer/.test(document.querySelector('.sheet').textContent) ? document.querySelector('.sheet').textContent : null), bmid), 20000);
    ok('…saves them as a freelancer, and the keys they held change', r && /is now freelancer/.test(r), r);
    r = await until(async () => { await pull(b); const v = await b.page.evaluate(() => ({ role: O.team.me.role, books: O.team.db.bookings.length, ring: Object.keys(O.team._.ring) })); return v.role === 'freelancer' && v.books === 0 ? v : null; }, 20000);
    ok('…and on their device the bookings and people are gone from the lists', r && r.ring.length === 0, r);

    // ---- a guest's access near its end (the owner's decision of 10 December 2026; js/org/guest-ends.js): the admin who
    // invited them is asked to extend it or remove them, in a sheet as the team opens and in Notices until it is done
    const sheetText = d => d.page.evaluate(() => { const el = document.querySelector('.sheet'); return el ? el.textContent : ''; });
    if (await a.page.$('.sheet button:has-text("Done")')) { await a.page.click('.sheet button:has-text("Done")'); await until(async () => !(await sheetText(a)), 5000); } // (the role change above)
    await a.page.evaluate(async () => { const S = await import('./js/org/shell.js'); await S.open(O.team); });
    await pull(a);
    r = await until(async () => { const t = await sheetText(a); return /access ends soon/.test(t) ? t : null; }, 10000);
    ok('as the team opens, the admin is asked about the guest whose access ends within 7 days: Extend 45 days, Remove guest or Later', r && /Gus is a guest until/.test(r) && /Extend 45 days/.test(r) && /Remove guest/.test(r) && /Later/.test(r), r || await sheetText(a));
    await a.page.click('.sheet button:has-text("Later")');
    r = await until(async () => !(await sheetText(a)), 5000);
    ok('…Later closes it', r === true);
    r = await a.page.evaluate(async () => { const G = await import('./js/org/guest-ends.js'); return { again: G.remind(O.team), mine: G.mine(O.team).length, kept: !!(O.team._.settings.guestsAsked && Object.keys(O.team._.settings.guestsAsked).length) }; });
    ok('…and it is not asked again that day (kept with the team\'s settings on this device)', r.again === false && r.mine === 1 && r.kept, r);
    await a.page.evaluate(async () => { const P = await import('./js/pages/team.js'); const root = document.createElement('div'); root.id = 'team-under-test'; document.body.append(root); O.teamOff = P.team.render(root); });
    r = await until(() => a.page.evaluate(() => { const li = document.querySelector('#team-under-test [data-kind="guest-ends"]'); return li ? li.textContent : null; }), 10000);
    ok('…the Team page\'s Notices keep it, with the same two buttons, and no second sheet', r && /Gus is a guest until/.test(r) && /Extend 45 days/.test(r) && /Remove guest/.test(r) && !(await sheetText(a)), r);
    await a.page.click('#team-under-test [data-kind="guest-ends"] button:has-text("Remove guest")');
    r = await until(async () => { const t = await sheetText(a); return /Remove Gus\?/.test(t) ? t : null; }, 5000);
    ok('…Remove guest is the Remove every member has', !!r, await sheetText(a));
    await a.page.click('.sheet button:has-text("Keep them")'); await until(async () => !(await sheetText(a)), 5000);
    r = await g.page.evaluate(async () => { const P = await import('./js/pages/team.js'), S = await import('./js/org/shell.js'); await S.open(O.team); const root = document.createElement('div'); document.body.append(root); const off = P.team.render(root); const t = root.querySelector('.org-head').textContent; off(); root.remove(); return t; });
    ok('the guest\'s own Team page says until when they are a guest', /You are a guest here until \d+ \w+ \d{4}\./.test(r), r);
    await a.page.click('#team-under-test [data-kind="guest-ends"] button:has-text("Extend 45 days")');
    r = await until(() => a.page.evaluate(gm => { const u = O.team.state.members[gm].until; return u > Date.now() + 44 * 86400e3 && !document.querySelector('#team-under-test [data-kind="guest-ends"]') ? u : null; }, gi.mid), 15000);
    ok('…Extend 45 days gives the guest 45 days from now (no more), and the notice goes', r && r <= Date.now() + 45 * 86400e3, r);
    r = await until(async () => { await pull(g); const u = await g.page.evaluate(() => O.team.state.members[O.team.me.mid].until); return u > Date.now() + 44 * 86400e3 ? u : null; }, 15000);
    ok('…and the guest\'s device has the new end and goes on syncing', !!r, r);
    await a.page.evaluate(() => { if (O.teamOff) O.teamOff(); document.getElementById('team-under-test').remove(); });

    // ---- the guest's Role and sharing sheet saved without touching the days keeps their end as it is
    const endWas = await a.page.evaluate(gm => O.team.state.members[gm].until, gi.mid);
    await a.page.evaluate(async gm => { const R = await import('./js/org/roles-ui.js'); R.roleSheet(O.team, gm); await new Promise(res => setTimeout(res, 50)); }, gi.mid);
    await a.page.click('.sheet button.btn.primary:has-text("Save")');
    await until(async () => { if (await a.page.$('.sheet button:has-text("Done")')) await a.page.click('.sheet button:has-text("Done")'); return !(await sheetText(a)); }, 15000);
    r = await a.page.evaluate(async gm => { await O.settle(); return O.team.state.members[gm].until; }, gi.mid);
    ok('a guest\'s Role and sharing saved with the days untouched keeps the end they have, to the millisecond', r === endWas, { r, endWas });
    // …and one given longer before the 45 days (an end 80 days away) keeps it when only their pages change; a new end is
    // written only when the admin changes the days
    r = await a.page.evaluate(async () => {
      const R = await import('./js/org/roles-ui.js'), out = {}, far = Date.now() + 80 * 86400e3;
      const fake = days => {
        const calls = [], m = { mid: 'mfar', role: 'guest', state: 'invited', name: 'Old Guest', pages: ['gear'], until: far };
        return { calls, team: { _: {}, rolesReady: true, db: {}, head: () => ({ n: 1 }), member: () => m,
          admin: { role: async (mid, g) => { calls.push(['role', g]); }, pages: async (mid, p) => { calls.push(['pages', p]); }, link: async () => {} } }, days };
      };
      for (const [k, edit] of [['same', null], ['pages', 'tick'], ['days', '10']]) {
        const f = fake(); R.roleSheet(f.team, 'mfar'); await new Promise(res => setTimeout(res, 30));
        if (k === 'same') out.shown = document.querySelector('#org-rs-days').value;
        if (edit === 'tick') document.querySelector('#org-rs-p-venues').click();
        if (k === 'days') { const d = document.querySelector('#org-rs-days'); d.value = edit; d.dispatchEvent(new Event('input', { bubbles: true })); }
        [...document.querySelectorAll('.sheet button.btn.primary')].find(b => /Save/.test(b.textContent)).click();
        await new Promise(res => setTimeout(res, 60));
        out[k] = f.calls; const s = document.querySelector('.sheet'); if (s) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await new Promise(res => setTimeout(res, 30));
      }
      out.far = far; return out;
    });
    ok('…a guest given 80 days before the cut: saved unchanged, nothing is written', r.same && r.same.length === 0, r);
    ok('…their pages changed, the end sent is the one they have (80 days away)', r.pages && r.pages.length === 1 && r.pages[0][1].until === r.far && JSON.stringify(r.pages[0][1].pages) === '["gear","venues"]', r);
    ok('…the days changed, a new end of that many days is asked for, and no kept end', r.days && r.days.length === 1 && r.days[0][1].days === 10 && !r.days[0][1].until, r);

    // ---- two guests due at once: Remove guest (then Keep them) or closing the sheet never skips the other one
    r = await a.page.evaluate(async () => {
      const G = await import('./js/org/guest-ends.js'), now = Date.now(), wait = ms => new Promise(res => setTimeout(res, ms));
      const text = () => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.textContent : ''; };
      const click = label => { const s = [...document.querySelectorAll('.sheet')].pop(), b = s && [...s.querySelectorAll('button')].find(x => x.textContent.trim() === label); if (b) b.click(); };
      const members = { madm: { role: 'admin', state: 'member', devices: {} }, mgA: { role: 'guest', state: 'member', pages: ['gear'], until: now + 3 * 86400e3, devices: {} }, mgB: { role: 'guest', state: 'member', pages: ['gear'], until: now + 4 * 86400e3, devices: {} } };
      const names = { madm: 'Ada', mgA: 'Anna', mgB: 'Bert' };
      const team = { _: { settings: {} }, state: { admin: 'madm', members }, me: { mid: 'madm', role: 'admin' }, can: k => k === 'admin', rolesReady: true,
        member: mid => (members[mid] ? { mid, name: names[mid], ...members[mid] } : null), head: () => ({ n: 1 }), admin: {} };
      const out = {};
      out.shown = G.remind(team); await wait(30); out.first = text();
      click('Remove guest'); await wait(30); out.removeAsk = text();
      click('Keep them'); await wait(30); out.afterKeep = text();
      click('Later'); await wait(30); out.second = text();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(30);
      // closed from its header on the first guest: the second is still asked about (only the guest shown is noted)
      const team2 = { ...team, _: { settings: {} } };
      G.remind(team2); await wait(30); out.first2 = text();
      [...document.querySelectorAll('.sheet [aria-label="Close"]')].pop().click(); await wait(30);
      out.again = G.remind(team2); await wait(30); out.again2 = text();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(30);
      out.left = !document.querySelector('.sheet');
      return out;
    });
    ok('two guests due: the sheet asks about the first (1 of 2)', r.shown === true && /Anna is a guest/.test(r.first) && /1 of 2/.test(r.first), r);
    ok('…Remove guest asks over it, and Keep them goes back to the same guest, the sheet still open', /Remove Anna\?/.test(r.removeAsk) && /Anna is a guest/.test(r.afterKeep) && /1 of 2/.test(r.afterKeep), r);
    ok('…then Later moves on to the second guest', /Bert is a guest/.test(r.second) && /2 of 2/.test(r.second), r);
    ok('…closed on the first guest, the second is asked about the next time', /Anna is a guest/.test(r.first2) && r.again === true && /Bert is a guest/.test(r.again2) && !/Anna is a guest/.test(r.again2) && r.left, r);

    for (const d of [a, b, f, g]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (browser) await browser.close(); if (org) await org.stop(); }
})();
