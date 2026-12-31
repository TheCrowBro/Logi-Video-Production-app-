// Contacts' data (Vdex 1.8.0): people with a kind, crew teams and companies, bookings that keep their client as text
// with a link beside it. Run in the page against the store itself, without clicks.
//  1. a copy shaped as 1.7.15 wrote it loads unchanged (its people and bookings exactly as they were), and everyone in
//     it is crew; blankDb() has the two new lists; what is not a record is left out of them;
//  2. kindOf(): absent, 'crew', 'client', 'both', anything else, null → crew, crew, client, both, crew, crew;
//  3. remove('companies'): the people lose it, a booking linked to it keeps its text and loses the link, each changed
//     record is stamped one moment after its copy, and the company is marked deleted;
//  4. remove('crewTeams') and remove('crew') of a client: the team's id off the people; the client's link off the
//     booking and off a stakeholder row;
//  5. mergeDb() with deletion marks from another device does the same, and leaves alone a record still on a list;
//  6. two devices, one adding a company and one a team, end with both after merging either way, and the same copy;
//  7. an older copy without the lists (as an older build's mergeDb uploads it) merged into one with them keeps them,
//     and makes no deletion mark;
//  8. a backup: exportJSON carries both lists; a 1.7.15 backup restored keeps this device's groups unstamped; a 1.8.0
//     backup replaces them and marks the missing ones deleted; carries() knows the lists;
//  9. resolveClient(): the link; the link ignored once the text was retyped; by name (case, accents, & for "and");
//     two companies of one name → none; a company before a person of the same name; a person → their company;
// 10. loadSample(): 6 people (4 crew, 2 clients), 2 companies, 1 crew team; Harbour by its link, Northline by name,
//     Kiln & Co nobody; the four crew are as they were;
// 11. a contact card that updates a client keeps their kind, companies and billing details, and puts the card's
//     title as their job title;
// 12. unsavedClients(): the names nobody is, most bookings first, the practice job left out.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');

  const r = await page.evaluate(async () => {
    const [s, ct, si] = await Promise.all([import('./js/store.js'), import('./js/contacts.js'), import('./js/share-import.js')]);
    const out = {}, J = x => JSON.parse(JSON.stringify(x)), blank = over => ({ ...s.blankDb(), ...over });
    // 1. a 1.7.15 copy
    const old = { version: 1, updatedAt: 5, profile: {}, crew: [{ id: 'p1', name: 'Sam', role: 'Gaffer', rate: 400, rateUnit: 'day', updatedAt: 3 }, { id: 'p2', name: 'Jo', updatedAt: 3 }],
      bookings: [{ id: 'b1', title: 'Job', client: 'Kiln & Co', date: '2026-12-01', crew: ['p1'], stakeholders: [{ name: 'Ana', role: 'Lead' }], updatedAt: 4 }], deleted: {} };
    localStorage.setItem('logi-db-v1', JSON.stringify(old)); s.reload();
    out.oldSame = JSON.stringify(s.db.crew) === JSON.stringify(old.crew) && JSON.stringify(s.db.bookings.map(b => ({ ...b }))) === JSON.stringify(s.db.bookings) && s.db.bookings[0].client === 'Kiln & Co' && !('clientId' in s.db.bookings[0]);
    out.oldCrew = s.db.crew.every(p => ct.kindOf(p) === 'crew');
    out.blank = J(s.blankDb()); out.lists = Array.isArray(s.db.crewTeams) && Array.isArray(s.db.companies) && !s.db.crewTeams.length;
    localStorage.setItem('logi-db-v1', JSON.stringify({ ...old, crewTeams: [null, 'x', { id: 't1', name: 'A' }, { name: 'no id' }], companies: 'nope' })); s.reload();
    out.recs = s.db.crewTeams.map(t => t.id).join() === 't1' && Array.isArray(s.db.companies) && s.db.companies.length === 0;
    // 2
    out.kinds = [{}, { kind: 'crew' }, { kind: 'client' }, { kind: 'both' }, { kind: 'boss' }, null].map(ct.kindOf).join();
    // 3. remove a company
    const seed = () => { s.replaceAll(J(blank({
      crew: [{ id: 'c1', kind: 'client', name: 'Ana Ruiz', companies: ['co1', 'co2'], crewTeams: [], updatedAt: 10 }, { id: 'c2', name: 'Sam', crewTeams: ['t1'], updatedAt: 10 }, { id: 'c3', kind: 'both', name: 'Rae', companies: ['co1'], crewTeams: ['t1'], updatedAt: 10 }],
      companies: [{ id: 'co1', name: 'Harbour Brewing Co.', updatedAt: 10 }, { id: 'co2', name: 'Other Co', updatedAt: 10 }], crewTeams: [{ id: 't1', name: 'A-team', updatedAt: 10 }],
      bookings: [{ id: 'b1', date: '2026-12-01', client: 'Harbour Brewing Co.', clientId: 'co1', clientLinkedAs: 'Harbour Brewing Co.', stakeholders: [{ name: 'Ana Ruiz', contactId: 'c1', linkedAs: 'Ana Ruiz' }, { name: 'Tom' }], crew: ['c2'], updatedAt: 10 },
        { id: 'b2', date: '2026-12-02', client: 'Ana Ruiz', clientId: 'c1', clientLinkedAs: 'Ana Ruiz', updatedAt: 10 }],
    }))); };
    seed();
    const at = id => ts => s.db.crew.find(p => p.id === id).updatedAt;
    const before = { c1: s.db.crew.find(p => p.id === 'c1').updatedAt, b1: s.db.bookings.find(b => b.id === 'b1').updatedAt, c2: at('c2')() };
    s.remove('companies', 'co1');
    const c1 = s.db.crew.find(p => p.id === 'c1'), c3 = s.db.crew.find(p => p.id === 'c3'), b1 = s.db.bookings.find(b => b.id === 'b1');
    out.coGone = c1.companies.join() === 'co2' && c3.companies.length === 0 && b1.client === 'Harbour Brewing Co.' && !('clientId' in b1) && !('clientLinkedAs' in b1);
    out.coStamped = c1.updatedAt === before.c1 + 1 && b1.updatedAt === before.b1 + 1 && at('c2')() === before.c2 && s.db.deleted.co1 > 0;
    // 4. a team, a client
    s.remove('crewTeams', 't1');
    out.teamGone = s.db.crew.every(p => !(p.crewTeams || []).includes('t1')) && s.db.crew.length === 3 && s.db.deleted.t1 > 0;
    s.remove('crew', 'c1');
    const b1b = s.db.bookings.find(b => b.id === 'b1'), b2 = s.db.bookings.find(b => b.id === 'b2');
    out.clientGone = b2.client === 'Ana Ruiz' && !('clientId' in b2) && !('contactId' in b1b.stakeholders[0]) && !('linkedAs' in b1b.stakeholders[0]) && b1b.stakeholders[0].name === 'Ana Ruiz' && b1b.stakeholders.length === 2;
    // 5. marks from another device
    seed();
    const here = J(s.db), there = { ...J(s.db), deleted: { ...here.deleted, co1: Date.now() + 5, t1: Date.now() + 5, c1: Date.now() + 5 } };
    there.companies = there.companies.filter(c => c.id !== 'co1'); there.crewTeams = []; there.crew = there.crew.filter(p => p.id !== 'c1');
    const m = s.mergeDb(here, there), mb1 = m.bookings.find(b => b.id === 'b1'), mb2 = m.bookings.find(b => b.id === 'b2');
    out.marks = !m.companies.some(c => c.id === 'co1') && !m.crew.some(p => (p.companies || []).includes('co1') || (p.crewTeams || []).includes('t1'))
      && mb1.client === 'Harbour Brewing Co.' && !('clientId' in mb1) && !('contactId' in mb1.stakeholders[0]) && mb2.client === 'Ana Ruiz' && !('clientId' in mb2);
    const restored = J(here); restored.companies[0].updatedAt = Date.now() + 99; // brought back after the deletion: still on the list
    const m2 = s.mergeDb(restored, { ...J(here), deleted: { co1: Date.now() + 5 } });
    out.restoredWhy = JSON.stringify({ cos: m2.companies.map(c => c.id), b1: m2.bookings.find(b => b.id === 'b1').clientId, c1: (m2.crew.find(p => p.id === 'c1') || {}).companies });
    out.restoredKept = m2.companies.some(c => c.id === 'co1') && m2.bookings.find(b => b.id === 'b1').clientId === 'co1' && m2.crew.find(p => p.id === 'c1').companies.includes('co1');
    // 6. two devices
    const A = J(here), B = J(here);
    A.companies.push({ id: 'coA', name: 'From A', updatedAt: 20 }); B.crewTeams.push({ id: 'tB', name: 'From B', updatedAt: 20 });
    const AB = s.mergeDb(A, B), BA = s.mergeDb(B, A);
    out.twoDevices = AB.companies.some(c => c.id === 'coA') && AB.crewTeams.some(t => t.id === 'tB') && BA.companies.some(c => c.id === 'coA') && BA.crewTeams.some(t => t.id === 'tB')
      && JSON.stringify([...AB.companies].sort((x, y) => x.id < y.id ? -1 : 1)) === JSON.stringify([...BA.companies].sort((x, y) => x.id < y.id ? -1 : 1));
    // 7. an older copy without the lists
    const oldCopy = J(here); delete oldCopy.crewTeams; delete oldCopy.companies;
    const m3 = s.mergeDb(J(here), oldCopy);
    out.olderKept = m3.companies.length === 2 && m3.crewTeams.length === 1 && !m3.deleted.co1 && !m3.deleted.t1;
    // 8. backups
    const file = JSON.parse(s.exportJSON());
    out.exported = Array.isArray(file.companies) && file.companies.length === 2 && Array.isArray(file.crewTeams) && file.crewTeams.length === 1;
    out.carries = s.carries(file, 'companies') && s.carries(file, 'crewTeams') && !s.carries({}, 'companies');
    const was = J(s.db.companies);
    const oldFile = J(file); delete oldFile.companies; delete oldFile.crewTeams;
    await new Promise(res => setTimeout(res, 30)); // (a restore in the same millisecond as the last one would stamp alike)
    s.replaceAll(oldFile);
    out.oldWhy = JSON.stringify({ was, now: s.db.companies, mark: s.db.deleted.co1 });
    out.oldBackup = JSON.stringify(s.db.companies) === JSON.stringify(was) && !s.db.deleted.co1;
    const newFile = J(file); newFile.companies = newFile.companies.filter(c => c.id === 'co1');
    s.replaceAll(newFile);
    out.newBackup = s.db.companies.map(c => c.id).join() === 'co1' && s.db.deleted.co2 > 0 && s.db.companies[0].updatedAt > 10;
    // 9. resolveClient
    const d = J(blank({ crew: [{ id: 'p1', kind: 'client', name: 'Ana Ruiz', companies: ['x', 'co1'] }, { id: 'p2', kind: 'client', name: 'Harbour Brewing Co.' }, { id: 'p3', name: 'Crew Only' }, { id: 'p4', kind: 'both', name: 'Café Zoë' }],
      companies: [{ id: 'co1', name: 'Harbour Brewing Co.' }, { id: 'co2', name: 'Kiln & Co' }, { id: 'co3', name: 'Twin' }, { id: 'co4', name: 'twin' }] }));
    const res = b => { const x = ct.resolveClient(b, d); return [x.company && x.company.id, x.person && x.person.id, x.via].join('/'); };
    out.res = [
      res({ client: 'Harbour Brewing Co.', clientId: 'co1', clientLinkedAs: 'Harbour Brewing Co.' }),
      res({ client: 'Retyped', clientId: 'co1', clientLinkedAs: 'Harbour Brewing Co.' }),
      res({ client: 'kiln and co' }), res({ client: 'KILN & CO.' }), res({ client: 'cafe zoe' }),
      res({ client: 'Twin' }), res({ client: 'Harbour Brewing Co.' }), res({ client: 'Ana Ruiz' }), res({ client: 'Crew Only' }), res({ client: '' }),
    ].join(' | ');
    // 10. the sample
    s.loadSample();
    const by = n => s.db.bookings.find(b => b.client === n);
    out.sample = { people: s.db.crew.length, crew: s.db.crew.filter(ct.isCrew).length, clients: s.db.crew.filter(p => ct.kindOf(p) === 'client').length, cos: s.db.companies.length, teams: s.db.crewTeams.length,
      harbour: ct.resolveClient(by('Harbour Brewing Co.')).via, northline: ct.resolveClient(by('Northline Legal')).via, kiln: ct.resolveClient(by('Kiln & Co')).via,
      four: s.db.crew.slice(0, 4).map(p => p.name).join(), noKind: s.db.crew.slice(0, 4).every(p => !('kind' in p)), stamped: s.db.companies.concat(s.db.crewTeams).every(x => x.updatedAt > 0) };
    // 12. names from bookings
    s.update(D => { D.bookings.push({ id: 'prac', date: '2026-01-01', client: 'Practice Client', practice: true, updatedAt: 1 }); });
    out.unsaved = ct.unsavedClients().map(x => `${x.name}:${x.n}`).join();
    // 11. a contact card over a client
    const ana = s.db.crew.find(p => p.name === 'Ana Ruiz');
    s.upsert('crew', { ...ana, billingAddress: '12 Dock Road', taxNumber: 'GB1' });
    const done = si.applyContact({ name: 'Ana Ruiz', email: 'ana@example.com', title: 'Head of marketing', phone: '+1 555 0199' }, 'update');
    const after = s.db.crew.find(p => p.id === ana.id);
    out.card = done && after.kind === 'client' && after.companies.join() === ana.companies.join() && after.billingAddress === '12 Dock Road' && after.taxNumber === 'GB1' && after.jobTitle === 'Head of marketing' && after.role === undefined;
    const fresh = si.applyContact({ name: 'New Person', email: 'new@example.com', title: 'Gaffer' }, 'new');
    out.cardNew = fresh && !('kind' in s.db.crew.find(p => p.id === fresh.person.id)) && s.db.crew.find(p => p.id === fresh.person.id).role === 'Gaffer';
    return out;
  });

  ok('1. a 1.7.15 copy loads with its people and bookings exactly as they were', r.oldSame);
  ok('1. …and everyone in it is crew', r.oldCrew);
  ok('1. blankDb() has crewTeams and companies, empty', Array.isArray(r.blank.crewTeams) && Array.isArray(r.blank.companies) && r.lists);
  ok('1. what is not a record is left out of the new lists', r.recs);
  ok('2. kindOf: absent, crew, client, both, anything else, null', r.kinds === 'crew,crew,client,both,crew,crew', r.kinds);
  ok('3. a company deleted: off its people; the booking keeps its text and loses the link', r.coGone);
  ok('3. …each changed record stamped one moment later, the others not; the company marked deleted', r.coStamped);
  ok('4. a crew team deleted: off its people, who stay', r.teamGone);
  ok('4. a client deleted: the booking keeps the name and loses the link; so does the stakeholder row', r.clientGone);
  ok('5. deletion marks from another device do the same cleanups', r.marks);
  ok('5. …and a record still on a list (restored) keeps its links', r.restoredKept, r.restoredWhy);
  ok('6. one device adds a company, another a team: both end with both, alike', r.twoDevices);
  ok('7. an older copy without the lists keeps this copy\'s groups, and marks nothing deleted', r.olderKept);
  ok('8. a backup carries both lists, and carries() knows them', r.exported && r.carries);
  ok('8. a 1.7.15 backup restored keeps this device\'s groups, unmarked', r.oldBackup, r.oldWhy);
  ok('8. a 1.8.0 backup replaces them, marking the missing ones deleted', r.newBackup);
  ok('9. resolveClient: link; retyped; by name with &, case and accents; twins none; company first; person and company', r.res === 'co1//link | // | co2//name | co2//name | /p4/name | // | co1//name | co1/p1/name | // | //', r.res);
  const sm = r.sample;
  ok('10. loadSample: 6 people (4 crew, 2 clients), 2 companies, 1 crew team, all stamped', sm.people === 6 && sm.crew === 4 && sm.clients === 2 && sm.cos === 2 && sm.teams === 1 && sm.stamped, JSON.stringify(sm));
  ok('10. …Harbour by its link, Northline by name, Kiln & Co nobody', sm.harbour === 'link' && sm.northline === 'name' && sm.kiln === null);
  ok('10. …the four crew as they were, with no kind', sm.four === 'Sam Rivera,Jo Chen,Mika Dahl,Priya Nair' && sm.noKind);
  ok('11. a contact card over a client keeps their kind, company and billing, and its title is their job title', r.card);
  ok('11. …and a new card is crew, with the title as role', r.cardNew);
  ok('12. names nobody is, most bookings first, without the practice job', r.unsaved === 'Lee & Marcus:2,Dockside Lettings:1,Kiln & Co:1,Portside Council:1', r.unsaved);
  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
