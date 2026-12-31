// Vdex for Organisations: Contacts in a team (Contacts 1.8.0; contacts design "Left for work/org" and §15). The owner's
// rule: members see client contacts and companies; their billing address and tax number only with Money; freelancers
// and guests see no client contacts, and their devices hold no client data.
//  A. The log and the Worker (through the real routes of the real Worker in workerd): the clients scope (SCOPE_ID 8) is
//     held by admins and by members with the Contacts page, never by a freelancer or a guest, whose pulls carry no
//     client record; it falls due when a member loses Contacts, and its new key does not reach them; a team made before
//     the clients scope keeps working without it.
//  B. On the page (js/org/split.js, merge3.js, shares.js, rates.js and js/contacts.js under a stand-in team): a person
//     split into crew, client and money parts and joined again; a booking saved by a device without the clients key
//     keeps its client link and its stakeholder rows' links; merge3 of client parts; a freelancer's share carries no
//     client id; a member without Money gets no billing lines; a member with Contacts but without client contacts gets
//     the plain Client box; an admin sees everything; a guest's writes that cross pages write nothing.
const path = require('path');
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, guestsFree: 4 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;
const rid22 = () => require('crypto').randomBytes(16).toString('base64url').slice(0, 22);

async function invite(admin, email, pages, more = {}) {
  const org = admin.org, prep = await admin.api('POST', '/t/' + admin.tid + '/invite/prepare', { email, ...(more.role ? { role: more.role } : {}) });
  if (prep.status !== 200) return { res: prep };
  const mid = 'm_' + rid22().slice(0, 16), body = { mid, ah: prep.body.ah, pages: [...pages], exp: org.now() + 14 * DAY, ...more };
  return { mid, res: await admin.post('invite', body) };
}
async function joinAs(org, admin, email, pages, more) {
  const inv = await invite(admin, email, pages, more); if (inv.res.status !== 200) throw new Error('no invitation ' + J(inv.res));
  const p = await org.person(email); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync();
  await admin.admit(p.req, 'admin'); await p.joined(); await p.sync();
  return p;
}

async function partA() {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const { proto, log } = org.K;
    ok('A. the clients scope is the ninth, SCOPE_ID 8, after the pages; a team made before it has the other eight (BASE_SCOPES)', proto.SCOPES[8] === 'clients' && proto.SCOPE_ID.clients === 8 && proto.SCOPES.length === 9 && J(proto.BASE_SCOPES) === J(proto.SCOPES.slice(0, 8)), J(proto.SCOPES));
    ok('A. scopesFor: a member with Contacts holds clients, one without does not; an admin holds every scope; a guest given Contacts and a freelancer never do',
      proto.scopesFor('member', ['bookings', 'crew']).includes('clients') && !proto.scopesFor('member', ['bookings', 'gear']).includes('clients') && J(proto.scopesFor('admin', [])) === J(proto.SCOPES)
      && !proto.scopesFor('guest', ['crew', 'bookings']).includes('clients') && !proto.scopesFor('freelancer', [], true).includes('clients'), J([proto.scopesFor('member', ['crew']), proto.scopesFor('guest', ['crew'])]));
    ok('A. a client contact and a company are client records (clients scope); a crew team is under Contacts\' crew key', proto.scopeOfKind('cli') === 'clients' && proto.scopeOfKind('comp') === 'clients' && proto.scopeOfKind('cteam') === 'crew' && proto.LIST_KIND.companies === 'comp' && proto.LIST_KIND.crewTeams === 'cteam');
    ok('A. a client\'s billing address and tax number are client data, sealed with the clients key, never the Money key: no money part holds them', !('compmoney' in proto.KINDS) && !proto.MONEY_SPLIT.comp && !proto.MONEY_SPLIT.crew.fields.includes('billingAddress') && !proto.MONEY_SPLIT.crew.fields.includes('taxNumber') && ['billingAddress', 'taxNumber'].every(f => proto.CLIENT_SPLIT.crew.fields.includes(f)) && J(proto.BILLING_FIELDS.comp) === J(['billingAddress', 'taxNumber']), J([proto.MONEY_SPLIT.crew, proto.CLIENT_SPLIT.crew]));
    ok('A. the Contacts page is called Contacts in member page lists and key notices', proto.PAGE_LABEL.crew === 'Contacts' && proto.scopeLabel('clients') === 'client contacts' && proto.scopeLabel('crew') === 'Contacts');

    await org.trialClear('ada.cts@example.com'); const ada = await org.person('ada.cts@example.com'); await ada.signIn('start');
    const r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    ok('A. a new team holds a key for every scope, clients among them', Object.keys(ada.ring).length === 9 && !!ada.ring.clients && !!ada.state.scopes.clients, J(Object.keys(ada.ring)));
    const mo = await joinAs(org, ada, 'mo.cts@example.com', ['bookings', 'crew']);
    const nm = await joinAs(org, ada, 'nm.cts@example.com', ['bookings', 'gear']);
    const gi = await joinAs(org, ada, 'gi.cts@example.com', ['crew', 'bookings'], { role: 'guest', until: org.now() + 3 * DAY });
    const fr = await joinAs(org, ada, 'fr.cts@example.com', [], { role: 'freelancer' });
    const bm = await joinAs(org, ada, 'bm.cts@example.com', ['bookings', 'money']);
    ok('A. the member with Contacts is given the clients key; the member without Contacts, the guest given Contacts and the freelancer are not',
      !!mo.ring.clients && !nm.ring.clients && !gi.ring.clients && !!gi.ring.crew && !fr.ring.clients && log.scopesOf(mo.state, mo.did).includes('clients') && !log.scopesOf(gi.state, gi.did).includes('clients'), J([Object.keys(mo.ring), Object.keys(nm.ring), Object.keys(gi.ring), Object.keys(fr.ring)]));

    await ada.push('crew:c1', { id: 'c1', name: 'Sam Rivera', role: 'Sound' });
    await ada.push('cli:c1', { id: 'c1', kind: 'both', jobTitle: 'Producer', companies: ['co1'] });
    await ada.push('cli:p9', { id: 'p9', name: 'CLIENT-SECRET Ana Ortiz', kind: 'client', phone: '+1 555 0199', companies: ['co1'], billingAddress: 'BILL-SECRET 9 Lane', taxNumber: 'BILL-SECRET GB9' });
    await ada.push('cmoney:p9', { rate: 400, rateUnit: 'day' });
    await ada.push('comp:co1', { id: 'co1', name: 'CLIENT-SECRET Harbour Co', billingAddress: 'BILL-SECRET 1 Quay St', taxNumber: 'BILL-SECRET GB123' });
    await ada.push('cteam:t1', { id: 't1', name: 'Camera team' });
    await ada.push('booking:b1', { id: 'b1', date: '2027-01-05', title: 'Harbour', client: 'Ana Ortiz', clientId: 'p9', clientLinkedAs: 'Ana Ortiz', crew: ['c1'] });
    for (const p of [mo, nm, gi, fr, bm]) { p.recs = {}; p.cursor = ''; await p.sync(); }
    const scopes = p => [...new Set(Object.values(p.recs).map(x => x.s))].sort().join(',');
    ok('A. a pull gives the member with Contacts the client records', /clients/.test(scopes(mo)), scopes(mo));
    let opened = null; for (const rec of Object.values(mo.recs)) if (rec.s === 'clients') { const inner = await mo.openRec(rec); if (inner.rid === 'cli:p9') opened = inner.body; }
    ok('A. …which open on their device: the client contact, whole', opened && opened.name === 'CLIENT-SECRET Ana Ortiz' && opened.kind === 'client', J(opened));
    ok('A. the guest given Contacts is sent no client record (they hold the crew key, not the clients one)', !/clients/.test(scopes(gi)) && /crew/.test(scopes(gi)), scopes(gi));
    ok('A. the member without Contacts is sent none either', !/clients/.test(scopes(nm)), scopes(nm));
    ok('A. the freelancer is sent no record at all', fr.last && fr.last.recs.length === 0, scopes(fr));
    let leaked = false; for (const p of [gi, nm, fr]) for (const rec of Object.values(p.recs)) { try { const inner = await p.openRec(rec); if (/CLIENT-SECRET/.test(JSON.stringify(inner.body))) leaked = true; } catch { /* not theirs to open */ } }
    ok('A. nothing a guest, freelancer or member without Contacts holds opens to client data', !leaked);
    let billed = false, moneyOpened = 0; for (const rec of Object.values(bm.recs)) { try { const inner = await bm.openRec(rec); if (rec.s === 'money') moneyOpened++; if (/BILL-SECRET|CLIENT-SECRET/.test(JSON.stringify(inner.body))) billed = true; } catch { /* not theirs to open */ } }
    ok('A. a member with Bookings and Money but without Contacts opens the client\'s rate (Money) and no record that holds a billing address or tax number', moneyOpened > 0 && !billed && !/clients/.test(scopes(bm)), J([moneyOpened, scopes(bm)]));
    const g = await gi.push('cli:p9', { id: 'p9', name: 'Guest was here', kind: 'client' }).catch(e => ({ thrown: String(e && e.message || e) }));
    ok('A. a guest cannot write a client record (no key to seal it with, and the server takes nothing from a guest)', !!g.thrown || (g.result && !g.result.ok), J(g));

    // A member who loses Contacts: the clients key falls due, and its next key does not reach them.
    await ada.post('pages', { mid: mo.mid, pages: ['bookings'] }); await ada.sync();
    ok('A. taking Contacts away from a member makes the clients key (and the crew key) due', !!ada.state.scopes.clients.due && !!ada.state.scopes.crew.due, J(ada.state.scopes.clients));
    const rot = await ada.rotate('clients');
    ok('A. the admin\'s device makes the next clients key, for the admins and members with Contacts only', rot.status === 200 && ada.state.scopes.clients.e === 2 && !ada.state.scopes.clients.due && !log.holders(ada.state, 'clients').includes(mo.did) && log.holders(ada.state, 'clients').includes(ada.did), J(rot.body));
    await mo.sync();
    ok('A. …and the member who lost Contacts holds no key to it', !log.scopesOf(mo.state, mo.did).includes('clients') && !(mo.ring.clients && mo.ring.clients.keys && mo.ring.clients.keys[2]), J(log.scopesOf(mo.state, mo.did)));

    // A team made before the clients scope.
    await org.trialClear('zed.cts@example.com'); const zed = await org.person('zed.cts@example.com'); await zed.signIn('start');
    const z = await zed.startTeam({ scopes: proto.BASE_SCOPES });
    const zm = z.status === 201 ? await joinAs(org, zed, 'zm.cts@example.com', ['bookings', 'crew']) : null;
    ok('A. a team made before the clients scope (eight keys) is still made and joined, and nobody in it holds or needs a clients key',
      z.status === 201 && !zed.state.scopes.clients && Object.keys(zed.ring).length === 8 && zm && !zm.ring.clients && J(log.holders(zed.state, 'clients')) === '[]' && !log.scopesOf(zm.state, zm.did).includes('clients'), J([z.status, zm && Object.keys(zm.ring)]));
    await zed.post('pages', { mid: zm.mid, pages: ['bookings'] }); await zed.sync();
    ok('A. …taking Contacts away there makes the crew key due and asks for no clients key', !!zed.state.scopes.crew.due && !zed.state.scopes.clients, J(Object.keys(zed.state.scopes)));
  } finally { if (org) await org.stop(); }
}

async function partB() {
  const browser = await chromium.launch();
  try {
    const errors = [];
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    const S = (fn, arg) => page.evaluate(fn, arg);

    // ---- split, join and foreign
    const s = await S(async () => {
      const [sp, sh] = await Promise.all([import('./js/org/split.js'), import('./js/org/shape.js')]);
      const client = { id: 'p9', name: 'Ana Ortiz', kind: 'client', jobTitle: 'Producer', companies: ['co1'], phone: '1', billingAddress: '1 Quay St', taxNumber: 'GB1', rate: 300, rateUnit: 'day', updatedAt: 5 };
      const both = { id: 'p2', name: 'Rae', role: 'Director', kind: 'both', jobTitle: 'CD', companies: ['co1'], crewTeams: ['t1'], rate: 500, rateUnit: 'day', updatedAt: 6 };
      const crew = { id: 'p3', name: 'Sam', role: 'Sound', updatedAt: 1 };
      const pc = sp.split('crew', client), pb = sp.split('crew', both), pk = sp.split('crew', crew);
      const before = { id: 'b', date: '2027-01-05', client: 'Harbour Co', clientId: 'co1', clientLinkedAs: 'Harbour Co', stakeholders: [{ name: 'Ana Ortiz', contactId: 'p9', linkedAs: 'Ana Ortiz' }, { name: 'Bo' }] };
      const saved = { id: 'b', date: '2027-01-06', client: 'Harbour Co', stakeholders: [{ name: 'Bo', contactId: 'planted', linkedAs: 'Bo' }, { name: 'Ana Ortiz', phone: '2' }, { name: 'Cy' }] };
      const noCli = sp.foreign('booking', saved, before, ['team', 'bookings', 'crew']), withCli = sp.foreign('booking', { ...saved, clientId: 'co2', clientLinkedAs: 'Harbour Co' }, before, ['team', 'bookings', 'crew', 'clients']);
      return {
        pc, pb, pk, backC: sp.join('crew', pc.core, pc.money, pc.client).record, backB: sp.join('crew', pb.core, pb.money, pb.client).record, viewB: sp.join('crew', pb.core, pb.money).record, viewC: sp.join('crew', null, pc.money).record,
        planted: sp.join('crew', { ...pb.core, kind: 'client', jobTitle: 'x' }, null).dropped, cliOk: sh.check('cli', pc.client).ok && sh.check('cli', pb.client).ok, noCli, withCli,
      };
    });
    ok('B. split: a client alone has no crew record; their whole card, billing details too, goes to the client part (clients key), their rate to money', s.pc.core === null && s.pc.client.name === 'Ana Ortiz' && s.pc.client.kind === 'client' && s.pc.client.billingAddress === '1 Quay St' && s.pc.client.taxNumber === 'GB1' && !('rate' in s.pc.client) && J(s.pc.money) === J({ rate: 300, rateUnit: 'day' }), J(s.pc));
    ok('B. split: crew and client keeps a crew record without kind, job title or companies; those go to the client part; crew teams stay with crew', s.pb.core && !('kind' in s.pb.core) && !('jobTitle' in s.pb.core) && !('companies' in s.pb.core) && J(s.pb.core.crewTeams) === '["t1"]' && s.pb.client.kind === 'both' && s.pb.client.jobTitle === 'CD' && s.pb.money.rate === 500, J(s.pb));
    ok('B. split: crew alone has no client part', s.pk.client === null && s.pk.core.name === 'Sam', J(s.pk));
    const sorted = o => Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
    ok('B. join puts each together again, and the parts pass their shapes', J(sorted(s.backC)) === J(sorted({ id: 'p9', name: 'Ana Ortiz', kind: 'client', jobTitle: 'Producer', companies: ['co1'], phone: '1', billingAddress: '1 Quay St', taxNumber: 'GB1', rate: 300, rateUnit: 'day', updatedAt: 5 })) && s.backB.kind === 'both' && s.backB.jobTitle === 'CD' && s.backB.rate === 500 && s.cliOk, J([s.backC, s.backB]));
    ok('B. without the clients key: crew and client shows as crew, a client alone not at all, and client fields planted in a crew record are dropped and named', !('kind' in s.viewB) && s.viewB.role === 'Director' && s.viewC === null && s.planted.includes('kind') && s.planted.includes('jobTitle'), J([s.viewB, s.viewC, s.planted]));
    ok('B. a booking saved by a device without the clients key keeps its client link', s.noCli.clientId === 'co1' && s.noCli.clientLinkedAs === 'Harbour Co' && s.noCli.date === '2027-01-06', J(s.noCli));
    ok('B. …and its stakeholder rows\' links by name: Ana keeps hers, a link the device planted is dropped, a new row has none', J(s.noCli.stakeholders) === J([{ name: 'Bo' }, { name: 'Ana Ortiz', phone: '2', contactId: 'p9', linkedAs: 'Ana Ortiz' }, { name: 'Cy' }]), J(s.noCli.stakeholders));
    ok('B. a device with the clients key changes them as it saves them', s.withCli.clientId === 'co2' && s.withCli.stakeholders[0].contactId === 'planted', J(s.withCli));

    // ---- merge3 of client parts
    const m = await S(async () => {
      const m3 = await import('./js/org/merge3.js');
      const base = { id: 'p9', name: 'Ana', kind: 'client', jobTitle: 'Producer', companies: ['co1'], phone: '' };
      const r = m3.merge3('cli', base, { ...base, jobTitle: 'Executive producer' }, { ...base, phone: '+1 555', companies: ['co1', 'co2'] });
      const r2 = m3.merge3('comp', { id: 'co1', name: 'Harbour' }, { id: 'co1', name: 'Harbour', website: 'https://example.com' }, { id: 'co1', name: 'Harbour Co' });
      return { r: r.merged, c: r.conflicts, r2: r2.merged };
    });
    ok('B. merge3(cli): a job title changed on one device and a phone and company on the other are both kept', m.r.jobTitle === 'Executive producer' && m.r.phone === '+1 555' && J(m.r.companies) === '["co1","co2"]', J(m));
    ok('B. merge3(comp): a company changed on two devices keeps both changes', m.r2.website === 'https://example.com' && m.r2.name === 'Harbour Co', J(m.r2));

    // ---- a freelancer's share; rate cards by company
    const sh = await S(async () => {
      const [shares, rates] = await Promise.all([import('./js/org/shares.js'), import('./js/org/rates.js')]);
      const b = { id: 'b1', date: '2027-01-05', title: 'Harbour', client: 'Ana Ortiz', clientId: 'p9', clientLinkedAs: 'Ana Ortiz', stakeholders: [{ name: 'Ana Ortiz', contactId: 'p9', linkedAs: 'Ana Ortiz', phone: '1' }], crew: ['c1'] };
      const out = shares.shareOf(b, { crew: id => (id === 'c1' ? { name: 'Sam', role: 'Sound' } : null), team: 'Harbour Films' });
      const db = { companies: [{ id: 'co1', name: 'Harbour Co' }], crew: [{ id: 'p9', name: 'Ana Ortiz', kind: 'client', companies: ['co1'] }], rateCards: [{ id: 'd', name: 'Standard', isDefault: true, rows: [] }, { id: 'h', name: 'Harbour rates', clients: ['Harbour Co'], rows: [] }] };
      // Team Budget's people cost prices a crew member from the same card as the quote and the hire rows (the company's)
      const tb = await import('./js/org/tbudget.js');
      const db2 = { ...db, crew: [...db.crew, { id: 'c1', name: 'Sam', role: 'Gaffer' }], rateCards: [{ id: 'd', name: 'Standard', isDefault: true, rows: [{ id: 'r', what: 'role', ref: 'Gaffer', day: 100 }] }, { id: 'h', name: 'Harbour rates', clients: ['Harbour Co'], rows: [{ id: 'r', what: 'role', ref: 'Gaffer', day: 300 }] }] };
      const on = tb.crewOn(db2, { ...b, crew: ['c1'] });
      return { out, json: JSON.stringify(out), byCo: rates.cardFor(db, 'Ana Ortiz', b).id, unlinked: rates.cardFor(db, 'Ana Ortiz', { ...b, client: 'Ana O.' }).id, plain: rates.cardFor(db, 'Ana Ortiz').id,
        hire: rates.hireRate(db2, b, 'Gaffer'), person: rates.personRate(db2, b.client, 'Gaffer', b), budget: on.map(x => x.rate), budgetUnlinked: tb.crewOn(db2, { ...b, client: 'Ana O.', crew: ['c1'] }).map(x => x.rate) };
    });
    ok('B. a freelancer\'s share of a booking carries the client\'s name only: no client id, no link, no stakeholder contact', sh.out.client === 'Ana Ortiz' && !/clientId|clientLinkedAs|contactId|linkedAs|"p9"/.test(sh.json) && !('stakeholders' in sh.out), sh.json);
    ok('B. a rate card that names a client contact\'s company prices their bookings; not once the client text has changed', sh.byCo === 'h' && sh.unlinked === 'd' && sh.plain === 'd', J(sh));
    ok('B. …and Team Budget\'s crew cost takes the same card as the hire rows: the company\'s', sh.hire && sh.hire.rate === 300 && sh.person && sh.person.amount === 300 && J(sh.budget) === '[300]' && J(sh.budgetUnlinked) === '[100]', J([sh.hire, sh.person, sh.budget, sh.budgetUnlinked]));

    // ---- the page under a stand-in team
    await S(() => import('./js/store.js').then(st => {
      st.loadSample();
      st.update(d => {
        d.companies = [{ id: 'co1', name: 'Harbour Co', billingAddress: '1 Quay St', taxNumber: 'GB1' }];
        d.crew.push({ id: 'p9', name: 'Ana Ortiz', kind: 'client', companies: ['co1'], phone: '+1 555 0199', billingAddress: '9 Lane', taxNumber: 'GB9' });
        d.bookings.push({ id: 'bk9', date: '2099-01-05', title: 'Harbour launch', client: 'Ana Ortiz', clientId: 'p9', clientLinkedAs: 'Ana Ortiz', stakeholders: [{ name: 'Ana Ortiz', contactId: 'p9', linkedAs: 'Ana Ortiz', phone: '+1 555 0199' }] });
      });
    }));
    const stub = can => S(c => import('./js/store.js').then(st => { const mine = st.personalDb(); st.showSpace({ id: 'stub', db: mine, can: w => !!c[w], gate: () => true, allows: () => true, changed() {} }); }), can);
    const probe = () => S(async () => {
      const [CT, st] = await Promise.all([import('./js/contacts.js'), import('./js/store.js')]);
      const b = st.db.bookings.find(x => x.id === 'bk9'), ana = st.db.crew.find(x => x.id === 'p9');
      b.stakeholders = [{ name: 'Ana Ortiz', contactId: 'p9', linkedAs: 'Ana Ortiz', phone: '+1 555 0199' }];   // (as made: an earlier probe's flow may have changed it)
      const form = CT.bookingForm(b, { fields: [{ key: 'client', label: 'Client' }, { key: 'stakeholders', label: 'Stakeholders' }], onSave: v => v });
      const before = JSON.stringify(st.db.bookings);
      const n = CT.flowToRows(st.db, ana, { ...ana, phone: '+1 555 0000', name: 'Ana Ortiz-Reyes' }, x => x.endDate || x.date, '2026-01-01');
      return {
        shown: { clients: CT.clientsShown(), groups: CT.groupsShown(), money: CT.moneyShown() }, bill: CT.billLines(b, 'Ana Ortiz', 'VAT'), list: !!form.fields[0].list, tool: !!form.fields[0].tool, pick: !!form.fields[1].pick,
        flowed: n, bookingsSame: before === JSON.stringify(st.db.bookings), rowSavable: CT.rowSavable({ name: 'New Person' }),
      };
    });
    // a guest given Contacts and Bookings (who holds no clients key: can('clients') no, can('write') no)
    await stub({ crew: true, bookings: true });
    let p = await probe();
    ok('B. a guest: no client contacts, groups or billing; the plain Client box; no billing lines', !p.shown.clients && !p.shown.groups && !p.list && !p.tool && !p.pick && p.bill.length === 0, J(p));
    ok('B. …and their device\'s flowToRows writes no booking, and no row is offered to save', p.flowed === 0 && p.bookingsSame && !p.rowSavable, J(p));
    // a member with Contacts in a team made before the clients scope (can('clients') no)
    await stub({ crew: true, bookings: true, write: true, money: true });
    p = await probe();
    ok('B. a member with Contacts but without client contacts gets the plain Client box and no billing lines', !p.shown.clients && !p.list && !p.tool && p.bill.length === 0, J(p));
    // a member with Contacts and client contacts, without Money
    await stub({ crew: true, bookings: true, write: true, clients: true, groups: true });
    p = await probe();
    ok('B. a member with Contacts sees client contacts and companies: the Client box lists them', p.shown.clients && p.shown.groups && p.list && p.tool && p.pick, J(p));
    ok('B. …but without Money, no billing address or tax number on a quote', !p.shown.money && p.bill.length === 0, J(p.bill));
    // A save that asks first (a team's double-booking check) and is then changed or given up makes no contact: the
    // company the Client box offered is made only once the booking is really saved.
    const asked = await S(async () => {
      const [CT, st] = await Promise.all([import('./js/contacts.js'), import('./js/store.js')]);
      const n = () => (st.db.companies || []).filter(c => c.name === 'Acme Asked').length;
      let apply = null, saved = null;
      const form = CT.bookingForm({ id: 'bk-ask', date: '2099-02-01', title: 'Asked' }, { fields: [{ key: 'client', label: 'Client' }], onSave: (v, ok, a) => { apply = a; saved = v; } });
      const input = document.createElement('input'); input.value = 'Acme Asked'; document.body.append(input);
      const tools = form.fields[0].tool(null, input); document.body.append(tools);
      tools.querySelector('[data-as="company"]').click();
      form.onSave({ client: 'Acme Asked', title: 'Asked' });
      const before = n(), linkedBefore = !!(saved && saved.clientId);
      apply(); apply();
      const out = { before, linkedBefore, after: n(), linked: !!(saved && saved.clientId) };
      tools.remove(); input.remove();
      st.update(d => { d.companies = d.companies.filter(c => c.name !== 'Acme Asked'); });
      return out;
    });
    ok('B. the company the Client box offered is not made while the save asks first; it is made, once, when the booking is saved', asked.before === 0 && !asked.linkedBefore && asked.after === 1 && asked.linked, J(asked));
    await S(() => window.logiGo('crew')); await sleep(400);
    ok('B. …nor on Contacts', (await page.locator('#page .crew-card strong').allInnerTexts()).includes('Ana Ortiz') && !/9 Lane|GB9|1 Quay St/.test(await page.locator('#page').innerText()));
    // a member with Contacts, client contacts and Money
    await stub({ crew: true, bookings: true, write: true, clients: true, groups: true, money: true });
    p = await probe();
    ok('B. with Money too: the billing lines are there', p.shown.money && p.bill.join('|') === '9 Lane|VAT number: GB9', J(p.bill));
    ok('B. …and a contact\'s change reaches the linked row of a booking still to come', p.flowed === 1 && !p.bookingsSame, J(p));
    // an admin (every page, clients, groups, Money, write)
    await stub({ crew: true, bookings: true, write: true, clients: true, groups: true, money: true, admin: true, gear: true, venues: true, insurance: true });
    p = await probe();
    ok('B. an admin sees everything: client contacts, companies, groups and billing', p.shown.clients && p.shown.groups && p.shown.money && p.list && p.bill.length > 0, J(p));
    await S(() => import('./js/store.js').then(st => st.showSpace(null))).catch(() => {});
    ok('B. no errors on the page', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

// C. Real devices in a team (the sync engine: js/org/sync.js assemble and tidyMoney, js/org/space.js changed()).
async function partC() {
  const B = require(path.join(REPO, 'tests/org-browser.cjs'));
  let org = null; const browser = await chromium.launch();
  const pull = d => d.page.evaluate(async () => { O.team._.shareAt = 0; await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 300)); await O.team._.run(() => {}); });
  const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await sleep(200); } };
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), m = await B.device(browser), q = await B.device(browser), g = await B.device(browser);
    await B.startTeam(org, a, 'ada.ctc@example.com');
    await B.joinTeam(org, a, m, 'mo.ctc@example.com', ['bookings', 'crew']);         // Contacts, no Money
    await B.joinTeam(org, a, q, 'quin.ctc@example.com', ['bookings', 'money']);      // Money, no Contacts
    const gi = await a.page.evaluate(() => O.team.admin.invite({ email: 'gil.ctc@example.com', name: 'Gil', pages: ['crew'], role: 'guest', days: 5 }));
    { const si = await B.signIn(org, g, 'gil.ctc@example.com', 'join'), i = si.invitations.find(x => x.mid === gi.mid) || {};
      await g.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]); }
    await pull(a);

    // The admin makes a client alone with billing details and a rate, a company with billing details, a crew team, a
    // person who is crew and client, and a booking linked to both.
    await a.page.evaluate(async () => { const t = Date.now(); O.store.update(d => {
      d.crew.push({ id: 'ana', name: 'Ana Ortiz', kind: 'client', phone: '+1 555 0199', billingAddress: 'BILL-SECRET 9 Lane', taxNumber: 'BILL-SECRET GB9', rate: 400, rateUnit: 'day', updatedAt: t });
      d.crew.push({ id: 'sam', name: 'Sam Rivera', role: 'Sound', kind: 'both', jobTitle: 'Producer', updatedAt: t });
      d.crew.push({ id: 'rae', name: 'Rae Lane', role: 'Director', kind: 'both', jobTitle: 'CD', updatedAt: t });
      d.companies.push({ id: 'co1', name: 'Harbour Co', billingAddress: 'BILL-SECRET 1 Quay St', taxNumber: 'BILL-SECRET GB123', updatedAt: t });
      d.crewTeams.push({ id: 't1', name: 'Camera team', updatedAt: t });
      d.bookings.push({ id: 'bk1', date: '2099-03-01', title: 'Harbour launch', client: 'Sam Rivera', clientId: 'sam', clientLinkedAs: 'Sam Rivera', stakeholders: [{ name: 'Sam Rivera', contactId: 'sam', linkedAs: 'Sam Rivera' }], updatedAt: t });
    }); await O.settle(); });
    for (const d of [m, q, g]) await pull(d);

    // 1. Billing details: never on the device of a member with Money and without Contacts; not shown or changed by one
    //    with Contacts and without Money.
    const onQ = await q.page.evaluate(() => { const x = O.team._; let bill = false, rate = null; for (const r of x.rows.values()) { if (r.ok && r.body && /BILL-SECRET/.test(JSON.stringify(r.body))) bill = true; if (r.ok && r.rid === 'cmoney:ana') rate = r.body.rate; } return { bill, rate }; });
    ok('C. a member with Money and without Contacts holds the client\'s rate and no billing address or tax number (not even sealed in the cache)', !onQ.bill && onQ.rate === 400, J(onQ));
    const onM = await m.page.evaluate(() => { const db = O.store.db, ana = db.crew.find(p => p.id === 'ana'), co = db.companies.find(c => c.id === 'co1'); return { ana: ana && { ...ana }, co: co && { ...co } }; });
    ok('C. a member with Contacts and without Money sees the client and the company, without their billing details', onM.ana && onM.co && !('billingAddress' in onM.ana) && !('taxNumber' in onM.ana) && !('billingAddress' in onM.co) && !('taxNumber' in onM.co), J(onM));
    await m.page.evaluate(async () => { const t = Date.now(); O.store.update(d => { const ana = d.crew.find(p => p.id === 'ana'), co = d.companies.find(c => c.id === 'co1'); ana.phone = '+1 555 0000'; ana.updatedAt = t; co.notes = 'Changed by Mo'; co.taxNumber = 'PLANTED'; co.updatedAt = t; }); await O.settle(); });
    await pull(a);
    const onA = await a.page.evaluate(() => { const db = O.store.db, ana = db.crew.find(p => p.id === 'ana'), co = db.companies.find(c => c.id === 'co1'); return { ana: { ...ana }, co: { ...co } }; });
    ok('C. …whose edits of them keep the billing details as they were, and plant none', onA.ana.phone === '+1 555 0000' && onA.ana.billingAddress === 'BILL-SECRET 9 Lane' && onA.ana.taxNumber === 'BILL-SECRET GB9' && onA.ana.rate === 400 && onA.co.notes === 'Changed by Mo' && onA.co.taxNumber === 'BILL-SECRET GB123' && onA.co.billingAddress === 'BILL-SECRET 1 Quay St', J(onA));

    // 2. A guest given Contacts holds the crew key, not the clients one: no crew teams in their copy (crew teams are kept
    //    where client contacts are), so an edit there assembles nothing again.
    const onG = await g.page.evaluate(() => ({ ring: Object.keys(O.team._.ring).sort(), teams: (O.store.db.crewTeams || []).length, crew: O.store.db.crew.map(p => p.id).sort() }));
    ok('C. a guest given Contacts has no crew teams in their copy, no client alone, and those who are crew and client as crew only', !onG.ring.includes('clients') && onG.ring.includes('crew') && onG.teams === 0 && J(onG.crew) === '["rae","sam"]', J(onG));

    // 3. Someone who was crew and becomes a client alone, seen by a device whose newest clients key has not come: the
    //    booking keeps its client and stakeholder links, and that device's edit of the booking keeps them too.
    // (the device's clients key taken away, and the wraps that would bring it back held from it while it pulls)
    const noWraps = async route => { const res = await route.fetch(); let body = await res.text(); try { const j = JSON.parse(body); if (Array.isArray(j.wraps)) j.wraps = j.wraps.filter(w => !w || w.s !== 'clients'); body = JSON.stringify(j); } catch { /* not JSON */ } await route.fulfill({ response: res, body }); };
    const isSync = u => /\/t\/[^/]+\/sync/.test(new URL(u).pathname);
    await m.ctx.route(isSync, noWraps);
    await m.page.evaluate(() => { const x = O.team._; O.heldKeys = x.ring.clients.keys; x.ring.clients = { ...x.ring.clients, keys: {} }; });
    await a.page.evaluate(async () => { O.store.update(d => { const sam = d.crew.find(p => p.id === 'sam'); sam.kind = 'client'; sam.updatedAt = Date.now(); }); await O.settle(); });
    const rows = await a.page.evaluate(() => { const x = O.team._, r = id => { const k = x.ridKey.get(id), w = k && x.rows.get(k); return w ? (w.body === null ? 'gone' : 'live') : 'none'; }; return { crew: r('crew:sam'), cli: r('cli:sam') }; });
    ok('C. (the admin\'s change deletes Sam\'s crew card and keeps their client part)', rows.crew === 'gone' && rows.cli === 'live', J(rows));
    await pull(m);
    const seen = await m.page.evaluate(() => { const b = O.store.db.bookings.find(x => x.id === 'bk1'); return { clientId: b.clientId, row: b.stakeholders[0].contactId, sam: O.store.db.crew.some(p => p.id === 'sam') }; });
    ok('C. a device that cannot open the client part yet still shows the booking\'s client and stakeholder links', seen.clientId === 'sam' && seen.row === 'sam' && !seen.sam, J(seen));
    await m.page.evaluate(async () => { O.store.update(d => { const b = d.bookings.find(x => x.id === 'bk1'); b.notes = 'Edited by Mo'; b.updatedAt = Date.now(); }); await O.settle(); });
    await m.ctx.unroute(isSync, noWraps);
    await m.page.evaluate(() => { const x = O.team._; x.ring.clients = { ...x.ring.clients, keys: O.heldKeys }; });
    const kept = await until(async () => { await pull(a); return a.page.evaluate(() => { const b = O.store.db.bookings.find(x => x.id === 'bk1'); return b.notes === 'Edited by Mo' ? { clientId: b.clientId, linked: b.clientLinkedAs, row: b.stakeholders[0].contactId, as: b.stakeholders[0].linkedAs } : null; }); });
    ok('C. …and its edit of the booking reaches the team with both links as they were', kept && kept.clientId === 'sam' && kept.linked === 'Sam Rivera' && kept.row === 'sam' && kept.as === 'Sam Rivera', J(kept));

    // 4. A client alone deleted by a member without Money: the admin's device deletes their money part (rate) too.
    await m.page.evaluate(async () => { O.store.update(d => { d.crew = d.crew.filter(p => p.id !== 'ana'); }); await O.settle(); });
    const tidy = await until(async () => { await pull(a); return a.page.evaluate(() => { const x = O.team._, k = x.ridKey.get('cmoney:ana'), r = k && x.rows.get(k), cl = x.rows.get(x.ridKey.get('cli:ana')); return cl && cl.body === null && r && r.body === null && !x.local.has('cmoney:ana') ? { cli: 'gone', money: 'gone' } : null; }); });
    ok('C. a client alone deleted by a member without Money: their rate (money part) is deleted by the admin\'s device', !!tidy, J(tidy));
    // 5. Wording: the admin activity log and the Not saved list name client contacts, crew teams and companies, and the
    //    person a part of theirs belongs to.
    await a.page.evaluate(async () => { const t = Date.now(); O.store.update(d => { const rae = d.crew.find(p => p.id === 'rae'), sam = d.crew.find(p => p.id === 'sam'), co = d.companies.find(c => c.id === 'co1'), tm = d.crewTeams.find(c => c.id === 't1'); rae.jobTitle = 'Creative director'; rae.updatedAt = t; sam.rate = 450; sam.rateUnit = 'day'; sam.updatedAt = t; co.notes = 'Pays in 30 days'; co.updatedAt = t; tm.name = 'Camera team A'; tm.updatedAt = t; }); await O.settle(); });
    const lines = await until(() => a.page.evaluate(async () => { const A = await import('./js/org/activity.js'); const r = await A.read(O.team), l = r.rows.map(x => A.line(x)); return l.some(x => /edited crew team/.test(x)) ? l : null; }), 20000);
    const said = re => (lines || []).some(l => re.test(l));
    ok('C. the activity log names a client contact\'s part by the person\'s name (on their crew card), a client\'s rate, a company and a crew team', said(/edited client contact “Rae Lane”$/) && said(/(created|edited) rate of “Sam Rivera”$/) && said(/edited company “Harbour Co”$/) && said(/edited crew team “Camera team A”$/), J((lines || []).slice(0, 12)));
    const notSaved = await a.page.evaluate(() => { const x = O.team._, add = (k, rid) => x.items.set(k, { kind: 'rec', rid, tries: 0, error: 'refused' }); add('t-1', 'comp:co1'); add('t-2', 'cli:rae'); add('t-3', 'cmoney:sam'); add('t-4', 'cteam:t1'); const out = O.outbox.list(O.team).filter(i => i.id.startsWith('t-')).map(i => i.what); for (const k of ['t-1', 't-2', 't-3', 't-4']) x.items.delete(k); return out; });
    ok('C. …and so does the Not saved list', J(notSaved) === J(['“Harbour Co” (company)', '“Rae Lane” (client contact)', '“Sam Rivera” (crew member’s rate)', '“Camera team A” (crew team)']), J(notSaved));
    for (const d of [a, m, q, g]) ok('C. no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } finally { await browser.close(); if (org) await org.stop(); }
}

(async () => {
  try { await partA(); } catch (e) { ok('A. ran to the end', false, String(e && e.stack || e)); }
  try { await partB(); } catch (e) { ok('B. ran to the end', false, String(e && e.stack || e)); }
  try { await partC(); } catch (e) { ok('C. ran to the end', false, String(e && e.stack || e)); }
})();
