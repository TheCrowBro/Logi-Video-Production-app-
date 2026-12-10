// Vdex for Organisations, departments (B2, idea 8; docs/organisations-design.md §15.6). The admin makes departments and
// puts members in one or more; they filter People, put a whole department's people on a booking, and each has a chat
// room. They are team data sealed like every record (team:main `depts`, and a member's dir record): the server never sees a
// department's name or who is in it. Only the admin writes them. An older Vdex (the build before departments) takes
// what a newer one writes without refusing it. Real devices against the organisation Worker in workerd.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 800);

// The build before departments: its proto.js and shape.js, as a team member still running it has them.
async function older() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-old-')), at = f => path.join(dir, f);
  for (const f of ['proto.js', 'shape.js']) fs.writeFileSync(at(f), execFileSync('git', ['-C', REPO, 'show', '41e00a6:js/org/' + f]));
  fs.writeFileSync(at('package.json'), '{"type":"module"}');
  const out = { proto: await import(at('proto.js')), shape: await import(at('shape.js')) };
  return out;
}

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    const sent = []; a.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/org/')) sent.push(r.postData() || ''); });
    await B.startTeam(org, a, 'ada.dept@example.com');
    await B.joinTeam(org, a, b, 'bea.dept@example.com', ['bookings', 'crew']);
    await B.joinTeam(org, a, c, 'cy.dept@example.com', ['bookings']);
    for (const d of [a, b, c]) await d.page.evaluate(async () => { O.D = await import('./js/org/depts.js'); O.M = await import('./js/org/members.js'); });

    /* ---- making departments and putting people in them ---- */
    const made = await a.page.evaluate(async () => {
      const cam = await O.D.save(O.team, { name: 'TEAM-SECRET Camera' }), snd = await O.D.save(O.team, { name: 'TEAM-SECRET Sound' });
      const bea = O.team.members().find(m => /bea/.test(m.email)), cy = O.team.members().find(m => /cy\./.test(m.email));
      await O.D.move(O.team, bea.mid, { add: [cam.id, snd.id] }); await O.D.move(O.team, cy.mid, { add: [snd.id] });
      await O.settle();
      return { cam: cam.id, snd: snd.id, bea: bea.mid, cy: cy.mid, depts: O.team.depts().map(d => d.name).sort(), left: O.team.pending().n };
    });
    ok('the admin makes two departments and puts Bea in both and Cy in Sound; everything is sent', made.depts.join() === 'TEAM-SECRET Camera,TEAM-SECRET Sound' && made.left === 0, made);
    const seen = await b.page.evaluate(async m => { await O.wait(async () => { await O.sync.pull(O.team); const me = O.team.members().find(x => x.mid === m.bea); return me && me.depts.length === 2; }); return { depts: O.team.depts().map(d => d.name).sort(), bea: O.team.members().find(x => x.mid === m.bea).depts.sort(), cy: O.team.members().find(x => x.mid === m.cy).depts }; }, made);
    ok('a member\'s device reads the departments and who is in each', seen.depts.join() === made.depts.join() && seen.bea.join() === [made.cam, made.snd].sort().join() && seen.cy.join() === made.snd, seen);
    ok('the server never saw a department\'s name: nothing the admin\'s device sent holds it in plain', !sent.some(s => /TEAM-SECRET (Camera|Sound)/.test(s)) && sent.length > 0, sent.filter(s => /Camera/.test(s)).slice(0, 2));

    /* ---- only the admin writes them ---- */
    const forbidden = await b.page.evaluate(async () => { const r = []; for (const f of [() => O.team.admin.depts([{ id: 'x'.repeat(22), name: 'Mine' }]), () => O.team.admin.inDepts(O.team.me.mid, [])]) { try { await f(); r.push('written'); } catch (e) { r.push(e.code || e.message); } } return r; });
    ok('a member\'s device cannot write the departments or anyone\'s place in them (forbidden)', forbidden.join() === 'forbidden,forbidden', forbidden);
    const bad = await a.page.evaluate(async () => { const r = []; for (const n of ['', '   ', 'team-secret camera']) { try { await O.D.save(O.team, { name: n }); r.push('saved'); } catch (e) { r.push(e.said ? 'said' : e.message); } } return r; });
    ok('a department needs a name, and two cannot share one', bad.join() === 'said,said,said', bad);

    /* ---- the People filter ---- */
    const people = await c.page.evaluate(async m => {
      const box = document.createElement('div'); document.body.append(box);
      const draw = () => box.replaceChildren(O.M.membersCard(O.team, draw));
      draw();
      const names = () => [...box.querySelectorAll('.org-person-name')].map(x => x.textContent.replace(' (you)', ''));
      const all = names(), sel = box.querySelector('#org-dept-filter'), opts = sel ? [...sel.options].map(o => o.textContent) : [];
      sel.value = m.cam; sel.dispatchEvent(new Event('change'));
      const cam = names(), sub = [...box.querySelectorAll('.org-person-sub')].map(x => x.textContent);
      const sel2 = box.querySelector('#org-dept-filter'); sel2.value = ''; sel2.dispatchEvent(new Event('change'));
      const back = names(); box.remove();
      return { all, opts, cam, sub, back };
    }, made);
    ok('People has a Department filter (Everyone and each department), and it shows only that department\'s people', people.opts.join() === 'Everyone,TEAM-SECRET Camera,TEAM-SECRET Sound' && people.all.length === 3 && people.cam.length === 1 && /bea/.test(people.cam[0]) && people.back.length === 3, people);
    ok('…and each person\'s line names their departments', people.sub.some(s => /TEAM-SECRET Camera, TEAM-SECRET Sound/.test(s)), people.sub);

    /* ---- a department as a crew group ---- */
    const crew = await a.page.evaluate(async m => {
      O.store.update(d => {
        d.crew.push({ id: 'c-bea', name: 'Bea (card)', role: 'Focus puller', email: 'BEA.dept@example.com ', updatedAt: Date.now() }, { id: 'c-gus', name: 'Gaffer Gus', role: 'Gaffer', updatedAt: Date.now() }, { id: 'c-out', name: 'Someone else', updatedAt: Date.now() });
        d.bookings.push({ id: 'bk1', title: 'TEAM-SECRET shoot', date: O.today ? O.today(3) : '2030-01-01', crew: ['c-out'], updatedAt: Date.now() });
      });
      await O.D.save(O.team, { id: m.cam, name: 'TEAM-SECRET Camera', crew: ['c-gus'] });
      await O.settle();
      const ids = O.D.crewOf(O.team, m.cam), n = O.D.addToBooking(O.team, 'bk1', m.cam), again = O.D.addToBooking(O.team, 'bk1', m.cam);
      await O.settle();
      return { ids: ids.sort(), n, again, crew: O.store.db.bookings.find(x => x.id === 'bk1').crew };
    }, made);
    ok('a department\'s crew group is the crew cards the admin put in it and those of its members (matched by address)', crew.ids.join() === 'c-bea,c-gus', crew);
    ok('Add a department puts them on a booking\'s crew once, and keeps who was there', crew.n === 2 && crew.again === 0 && crew.crew.join() === 'c-out,c-bea,c-gus', crew);
    const onB = await b.page.evaluate(async () => O.wait(async () => { await O.sync.pull(O.team); const bk = O.store.db.bookings.find(x => x.id === 'bk1'); return bk && bk.crew.length === 3 && bk.crew.join(); }));
    ok('…and a member\'s device sees the booking\'s new crew', onB === 'c-out,c-bea,c-gus', onB);

    /* ---- a department's chat ---- */
    const room = await b.page.evaluate(async m => { const r = O.proto.roomOfDept(m.snd); await O.outbox.message(O.team, { room: r, text: 'TEAM-SECRET sound check at 9' }); await O.settle(); return r; }, made);
    const heard = await c.page.evaluate(async r => O.wait(async () => { await O.sync.pull(O.team); const ms = await O.sync.room(O.team, r); return ms.length && ms[0].text; }, 15000), room);
    ok('a department has a chat room of its own (d.<id>): Bea writes in Sound\'s, Cy reads it', /^d\.[A-Za-z0-9_-]{22}$/.test(room) && heard === 'TEAM-SECRET sound check at 9', [room, heard]);
    ok('…sealed: the server never had the words', !sent.some(s => /sound check/.test(s)));
    const page = await c.page.evaluate(async r => { try { const p = await O.team._.req('room', { params: { room: r }, query: { limit: 5 }, quiet: true }); return { n: p.msgs.length, v: p.v }; } catch (e) { return { error: e.code || String(e), status: e.status }; } }, room);
    ok('…and a department room\'s history is served a page at a time (GET /t/:t/room/d.<id>), as a booking\'s is', page.n === 1 && page.v >= 1, page);
    const cardText = await c.page.evaluate(async () => { await O.stub('depts'); await O.wait(() => document.querySelectorAll('#org-stub .org-dept').length === 2); const el = document.querySelector('#org-stub .org-depts'); return { text: el.textContent, chats: el.querySelectorAll('[data-dept-chat]').length, edits: el.querySelectorAll('[data-dept-edit]').length, add: !!el.querySelector('[data-dept-new]') }; });
    const freeCard = await c.page.evaluate(() => { const f = Object.create(O.team); Object.defineProperty(f, 'me', { value: { ...O.team.me, role: 'freelancer' } }); const el = document.createElement('div'); O.D.card(el, f); return { depts: el.querySelectorAll('.org-dept').length, chats: el.querySelectorAll('[data-dept-chat]').length }; });
    ok('…a freelancer\'s card offers no department chat (they are the admin\'s and members\')', freeCard.depts === 2 && freeCard.chats === 0, freeCard);
    ok('the Departments card shows every department with its members and a Chat button; a member has no New or Change', cardText.chats === 2 && cardText.edits === 0 && !cardText.add && /TEAM-SECRET Sound \(yours\)/.test(cardText.text), cardText);
    const adminCard = await a.page.evaluate(async () => { await O.stub('depts'); await O.wait(() => document.querySelectorAll('#org-stub [data-dept-edit]').length === 2); return { edits: document.querySelectorAll('#org-stub [data-dept-edit]').length, add: !!document.querySelector('#org-stub [data-dept-new]') }; });
    ok('…the admin\'s card has New department and Change', adminCard.edits === 2 && adminCard.add, adminCard);

    /* ---- the admin's screen: New department, with members ---- */
    const ui = await a.page.evaluate(async () => {
      document.querySelector('#org-stub [data-dept-new]').click();
      await O.wait(() => document.querySelector('#org-dept-name'));
      document.querySelector('#org-dept-name').value = 'TEAM-SECRET Edit';
      const cy = O.team.members().find(m => /cy\./.test(m.email));
      document.querySelector('#org-dept-m-' + cy.mid).checked = true;
      [...document.querySelectorAll('.sheet button')].find(x => x.textContent === 'Save').click();
      await O.wait(() => O.team.depts().some(d => d.name === 'TEAM-SECRET Edit') && O.team.member(cy.mid).depts.length === 2);
      await O.settle();
      const ed = O.team.depts().find(d => d.name === 'TEAM-SECRET Edit');
      return { ok: !!ed, cy: O.team.member(cy.mid).depts.includes(ed && ed.id) };
    });
    ok('New department on the admin\'s screen makes it, with the members ticked', ui.ok && ui.cy, ui);
    const del = await a.page.evaluate(async m => { const ed = O.team.depts().find(d => d.name === 'TEAM-SECRET Edit'); await O.D.remove(O.team, ed.id); await O.settle(); return { left: O.team.depts().map(d => d.name).sort(), cy: O.team.member(m.cy).depts }; }, made);
    ok('deleting a department takes it off its members too', del.left.join() === 'TEAM-SECRET Camera,TEAM-SECRET Sound' && del.cy.join() === made.snd, del);

    /* ---- an older Vdex in the team ---- */
    const old = await older();
    const recs = await a.page.evaluate(() => ({ depts: { name: 'TEAM-SECRET films', depts: O.team.depts(), updatedAt: 1 }, dir: { name: 'Bea', email: 'bea@example.com', depts: O.team.depts().map(d => d.id), updatedAt: 1 } }));
    const oldTeam = old.shape.check('team', recs.depts), oldDir = old.shape.check('dir', recs.dir);
    ok('an older Vdex takes team:main with departments and a dir record with departments as it takes any (it refuses neither)', oldTeam.ok && oldDir.ok, [oldTeam, oldDir]);
    ok('…and knows no department room, so it lists none (and refuses nothing for it)', old.proto.scopeOfRoom(room) === null);
    const now = await import(path.join(ROOT, 'js/org/shape.js'));
    const checks = [now.check('team', { depts: [{ id: 'a', name: '' }] }), now.check('team', { depts: [{ id: 'a', name: 'X' }, { id: 'a', name: 'Y' }] }), now.check('dir', { name: 'B', depts: 'x' }), now.check('team', recs.depts), now.check('dir', recs.dir)];
    ok('this build checks them: a department has a name and an id of its own, and a member\'s departments are a list of ids', checks.map(r => r.ok).join() === 'false,false,false,true,true', checks);
    for (const d of [a, b, c]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
