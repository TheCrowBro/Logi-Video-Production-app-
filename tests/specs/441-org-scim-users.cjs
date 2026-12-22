// Vdex for Organisations, SCIM's people (B6, Part C; cloudflare/org/scim-proto.mjs), at the module, over a store in
// memory: Okta's and Entra's own sequences (tests/org-mock-scim.cjs), then each form by itself: what is read and kept,
// filters, paging, PUT, PATCH, two changes at once, what Vdex says it supports, Groups, and SCIM's refusals.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const J = v => String(JSON.stringify(v)).slice(0, 900);
const { memoryStore, direct, okta, entra, URN, TYPE } = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const ada = { userName: 'Ada.Reed@studio.example', givenName: 'Ada', familyName: 'Reed', externalId: '00u1ada' };
const bea = { userName: 'bea@studio.example', givenName: 'Bea', familyName: 'Stone', externalId: 'c5b1-bea', email: 'bea.stone@studio.example' };

(async () => {
  const M = await import(path.join(ROOT, 'cloudflare/org/scim-proto.mjs'));
  const world = (o = {}) => { const store = memoryStore(o), send = direct(M, store); return { store, send, last: () => store.log[store.log.length - 1], req: (m, p, b, type = TYPE) => send(m, p, b === undefined ? {} : { type, body: typeof b === 'string' ? b : JSON.stringify(b) }) }; };
  const isErr = (r, status, type) => r.status === status && r.body.schemas[0] === 'urn:ietf:params:scim:api:messages:2.0:Error' && r.body.status === String(status) && r.body.scimType === type && !!r.body.detail;

  /* ---- Okta ---- */
  for (const patch of [true, false]) {
    const w = world(), o = okta(w.send, { patch }), as = patch ? 'Okta (from its catalogue)' : 'Okta (an app made with its wizard)';
    ok(`${as}: the connection test lists people, none yet`, (await o.test()).totalResults === 0);
    ok(`${as}: someone not there is an empty list (200), not a 404`, (await o.find(ada.userName)).totalResults === 0);
    const u = await o.assign(ada), made = w.send.trace[w.send.trace.length - 1];
    ok(`${as}: assigned, the person is made (201, with their address)`, made.status === 201 && made.headers.location === u.meta.location && u.meta.location.endsWith('/Users/' + u.id) && u.active === true && u.userName === ada.userName && u.externalId === ada.externalId && u.name.givenName === 'Ada' && u.emails[0].value === ada.userName && u.emails[0].primary === true, J(made));
    ok(`${as}: …the store told their address, and nothing to act on`, w.last().do === 'create' && w.last().address === 'ada.reed@studio.example' && w.last().change === '', J(w.last()));
    ok(`${as}: the password, locale and display name it sends are kept nowhere and said back nowhere`, !J([...w.store.rows.values()]).includes('1mz050nq') && !/password|locale|displayName/.test(J([...w.store.rows.values()]) + J(made.body)));
    ok(`${as}: assigned again, the same person is written over, not made twice`, (await o.assign({ ...ada, familyName: 'Reid' })).id === u.id && w.store.rows.size === 1);
    const ch = await o.change(u.id, { name: { givenName: 'Adah', middleName: 'Excited', familyName: 'Reid' } });
    ok(`${as}: a changed profile is a PUT of the whole (200)`, ch.name.givenName === 'Adah' && ch.externalId === ada.externalId && Date.parse(ch.meta.lastModified) > Date.parse(ch.meta.created), J(ch));
    const off = await o.unassign(u.id);
    ok(`${as}: unassigned, they are switched off (200), and the store is told so once, with the write`, off.active === false && w.last().do === 'save' && w.last().change === 'off' && w.store.log.filter(l => l.change).length === 1, J(w.last()));
    ok(`${as}: …and still found and read`, (await o.find(ada.userName.toUpperCase())).Resources[0].active === false && (await w.req('GET', '/Users/' + u.id)).body.active === false);
    ok(`${as}: assigned once more, they are switched on again`, (await o.reassign(u.id)).active === true && w.last().change === 'on');
  }

  /* ---- Entra ---- */
  for (const flag of [false, true]) for (const match of ['externalId', 'userName']) {
    const w = world(), e = entra(w.send, { flag, match }), as = `Entra (${flag ? 'as the standard says' : '"Replace", "False"'}, matching ${match})`;
    ok(`${as}: its connection test passes`, await e.test());
    const u = await e.sync(bea);
    ok(`${as}: a person is made, their work address the one invited`, u.name.formatted === 'Bea Stone' && w.last().address === 'bea.stone@studio.example' && !/employeeNumber|roles/.test(J(u)), J(u));
    ok(`${as}: with nothing changed, nothing is written`, (await e.sync(bea)).id === u.id && w.store.log.length === 1);
    const v = await e.sync({ ...bea, givenName: 'Beatrice', familyName: 'Stones', email: 'b.stones@studio.example' });
    ok(`${as}: a changed name and address come through its PATCH, the whole name with them`, v.name.givenName === 'Beatrice' && v.name.formatted === 'Beatrice Stones' && v.emails.length === 1 && v.emails[0].value === 'b.stones@studio.example' && v.emails[0].primary === true && w.last().moved === true, J(v));
    ok(`${as}: switched off`, (await e.disable(u.id)).active === false && w.last().change === 'off');
    ok(`${as}: …someone off is still listed`, (await e.find(bea[match])).Resources[0].active === false);
    ok(`${as}: …and said off again, the store is told (a lock-out lifted meanwhile is its to decide)`, (await e.disable(u.id)).active === false && w.last().change === 'still-off');
    ok(`${as}: switched on again`, (await e.enable(u.id)).active === true && w.last().change === 'on');
    await e.disable(u.id); await e.drop(u.id);
    ok(`${as}: deleted, they are gone`, (await e.find(bea[match])).totalResults === 0 && isErr(await w.req('GET', '/Users/' + u.id), 404) && isErr(await w.req('DELETE', '/Users/' + u.id), 404));
  }

  /* ---- made: what is read, what is refused ---- */
  const w = world(), post = (b, type) => w.req('POST', '/Users', b, type), one = (await post({ userName: 'cy@studio.example' })).body;
  ok('only a userName is needed: active, and what there is none of is left out', one.active === true && !('name' in one) && !('emails' in one) && !('externalId' in one) && !J(one).includes('null'), J(one));
  ok('the same userName in another casing is already there (409 uniqueness)', isErr(await post({ userName: 'CY@studio.example' }), 409, 'uniqueness'));
  const refusedPosts = { 'no userName': {}, 'a blank one': { userName: '  ' }, 'a number': { userName: 7 }, 'a line break in it': { userName: 'a\nb' }, 'half a character': '{"userName":"a\\ud800"}', 'too long': { userName: 'x'.repeat(255) }, 'an active that is neither': { userName: 'd', active: 'no' }, 'a number for active': { userName: 'd', active: 0 }, 'a name that is text': { userName: 'd', name: 'Dee' }, 'emails that are text': { userName: 'd', emails: ['d@x.example'] }, 'too many emails': { userName: 'd', emails: Array.from({ length: 11 }, (_, i) => ({ value: i + '@x.example' })) } };
  for (const [n, b] of Object.entries(refusedPosts)) ok('refused as invalidValue: ' + n, isErr(await post(b), 400, 'invalidValue'));
  for (const [n, b] of Object.entries({ 'a list': [], 'no object': 'null', 'the wrong schema': { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], userName: 'd' }, 'one attribute twice, in two casings': '{"userName":"d","active":true,"Active":false}' })) ok('refused as invalidSyntax: ' + n, isErr(await post(b), 400, 'invalidSyntax'));
  ok('…and none of them was made; no refusal repeats what was sent', w.store.rows.size === 1 && !w.send.trace.filter(t => t.status >= 400).some(t => /studio\.example|x\.example/.test(J(t.body))));
  const odd = await post('{"USERNAME":"dee","urn:ietf:params:scim:schemas:core:2.0:User:externalId":"x1","Active":"TRUE","__proto__":{"active":false},"constructor":1,"emails":[{"value":"home@x.example","type":"home"},{"value":"Dee@X.example","type":"Work"},{"value":null}],"name":{"GivenName":"Dée","toString":"x"}}');
  ok('names of attributes are read in any casing, with or without their schema before them; the rest is left alone', odd.status === 201 && odd.body.userName === 'dee' && odd.body.externalId === 'x1' && odd.body.active === true && odd.body.emails.length === 2 && J(odd.body.name) === J({ givenName: 'Dée' }), J(odd));
  ok('…and with no primary address, the work one is the person\'s', w.last().address === 'dee@x.example', J(w.last()));
  await post({ userName: 'no-address', emails: [{ value: 'not an address', primary: true }] });
  ok('someone with nothing that is an address is taken, with none', w.last().do === 'create' && w.last().address === '', J(w.last()));
  await post({ userName: 'gone@x.example', active: false });
  ok('someone made already switched off is said to be off', w.last().change === 'off');
  ok('someone is refused once the list is full (403)', isErr(await world({ max: 0 }).req('POST', '/Users', { userName: 'z' }), 403));

  /* ---- filters and pages ---- */
  const f = world(); for (let i = 1; i <= 7; i++) await f.req('POST', '/Users', { userName: `p${i}+crew@x.example`, externalId: i < 3 ? 'same' : 'e' + i });
  await f.req('POST', '/Users', { userName: 'quo"te\\', externalId: 'E7' });
  const get = q => f.req('GET', '/Users' + q), names = r => (r.body.Resources || []).map(u => u.userName), by = s => get('?filter=' + encodeURIComponent(s));
  const finds = [['userName eq "P3+crew@x.example"', 1], ['USERNAME EQ "p3+crew@x.example"', 1], ['  userName   eq "p3+crew@x.example"  ', 1], [URN.user + ':userName eq "p3+crew@x.example"', 1], ['externalId eq "same"', 2], ['externalId eq "SAME"', 0], ['externalId eq "e7"', 1], ['externalId eq "same" and userName eq "p2+crew@x.example"', 1], ['externalId eq "same" AND userName eq "p3+crew@x.example"', 0], ['userName eq "p1+crew@x.example" and userName eq "p2+crew@x.example"', 0], ['userName eq "quo\\"te\\\\"', 1], ['userName eq "x and y"', 0], ['userName eq ""', 0]];
  for (const [s, n] of finds) { const r = await by(s); ok(`filter ${s.replace(URN.user, 'urn:…:User')} finds ${n}`, r.status === 200 && r.body.totalResults === n && r.body.Resources.length === n, J(r)); }
  const plus = await get('?filter=userName%20eq%20%22p4+crew@x.example%22'), form = await get('?filter=userName+eq+%22p4%2Bcrew%40x.example%22');
  ok('a + in an address is itself, whichever way the query is written', plus.body.totalResults === 1 && form.body.totalResults === 1, J([plus, form]));
  for (const s of ['userName co "p"', 'userName sw "p"', 'userName pr', 'not (userName eq "a")', 'userName eq "a" or userName eq "b"', '(userName eq "a")', 'userName eq "a" and', 'userName eq "a"and externalId eq "b"', 'userName eq a', 'userName eq "a', 'userName eq true', 'active eq true', 'emails[type eq "work"].value eq "a"', 'constructor eq "a"', 'x'.repeat(5000)]) ok('refused as invalidFilter: ' + s.slice(0, 50), isErr(await by(s), 400, 'invalidFilter'));
  { const t = Date.now(); await by('userName eq "' + '\\"'.repeat(1900)); await by(' '.repeat(3900)); ok('…and a hostile one costs no time', Date.now() - t < 500, Date.now() - t); }
  const all = await get(''), p1 = await get('?startIndex=1&count=3'), p2 = await get('?startIndex=4&count=3'), p3 = await get('?startIndex=7&count=3'), past = await get('?startIndex=50&count=3');
  ok('pages: whole numbers from 1, together the whole list in one order', all.body.totalResults === 8 && J([p1, p2, p3].flatMap(names)) === J(names(all)) && p2.body.startIndex === 4 && p2.body.itemsPerPage === 3 && p3.body.itemsPerPage === 2 && p3.body.totalResults === 8, J([p1.body.itemsPerPage, p2.body.startIndex]));
  ok('…past the end is empty, and count=0 only counts', past.status === 200 && past.body.Resources.length === 0 && past.body.totalResults === 8 && (await get('?count=0')).body.totalResults === 8 && (await get('?count=0')).body.Resources.length === 0);
  ok('…less than 1 is 1, less than none is none, and what is no number is refused', (await get('?startIndex=-5&count=1')).body.startIndex === 1 && (await get('?count=-1')).body.itemsPerPage === 0 && isErr(await get('?count=ten'), 400, 'invalidValue') && isErr(await get('?startIndex=1.5'), 400, 'invalidValue'));
  let took = 0; await M.scim({ method: 'GET', path: '/Users', search: '?count=100000', base: 'https://x', type: '', body: '' }, { find: async o => { took = o.take; return { total: 0, rows: [] }; } });
  ok('…and no page is more than the most Vdex says (200)', took === 200, took);
  ok('Okta\'s import of everyone, three at a time, brings each once', new Set((await okta(f.send).importAll(3)).map(u => u.id)).size === 8);

  /* ---- PUT ---- */
  const p = world(), full = { schemas: [URN.user], userName: 'eve@x.example', externalId: 'E1', name: { givenName: 'Eve', familyName: 'Lund' }, emails: [{ value: 'eve@x.example', type: 'work', primary: true }], active: true };
  const eve = (await p.req('POST', '/Users', full)).body, at = '/Users/' + eve.id, put = b => p.req('PUT', at, b);
  await p.req('POST', '/Users', { userName: 'fay@x.example' });
  const bare = await put({ userName: 'eve@x.example', id: 'someone-else', active: 'False' });
  ok('PUT replaces: what it leaves out goes, the id stays, and "False" switches off', bare.status === 200 && bare.body.id === eve.id && !bare.body.name && !bare.body.emails && !bare.body.externalId && bare.body.active === false && p.last().change === 'off', J(bare));
  const quiet = await put({ ...full, active: undefined });
  ok('…but one that does not say active neither locks out nor lets in', quiet.body.active === false && p.last().change === '', J(p.last()));
  ok('…nor does active: null', (await put({ ...full, active: null })).body.active === false);
  ok('PUT to a userName someone else has is a 409', isErr(await put({ ...full, userName: 'FAY@x.example' }), 409, 'uniqueness'));
  ok('PUT of someone not there is a 404, whatever their id looks like', isErr(await p.req('PUT', '/Users/' + '0'.repeat(8) + '-0000-4000-8000-' + '0'.repeat(12), full), 404) && isErr(await p.req('PUT', '/Users/__proto__', full), 404));

  /* ---- PATCH ---- */
  await put(full);
  const patch = (...Operations) => p.req('PATCH', at, { schemas: [URN.patch], Operations }), kept = () => p.store.rows.get(eve.id).u;
  const forms = [
    ['Replace, path active, "False"', { op: 'Replace', path: 'active', value: 'False' }, u => u.active === false],
    ['Add, path active, "True"', { op: 'Add', path: 'active', value: 'True' }, u => u.active === true],
    ['no path, { active: false }', { op: 'replace', value: { active: false } }, u => u.active === false],
    ['no path, { Active: "true" }', { op: 'REPLACE', value: { Active: 'true' } }, u => u.active === true],
    ['the path with its schema before it', { op: 'replace', path: URN.user + ':name.familyName', value: 'Lunde' }, u => u.name.familyName === 'Lunde' && u.name.givenName === 'Eve'],
    ['no path, names that are paths, an id and an extension', { op: 'replace', value: { id: eve.id, 'name.givenName': 'Eva', 'emails[type eq "work"].value': 'eva@x.example', [URN.ext]: { department: 'Post' }, [URN.ext + ':manager']: { value: '9' } } }, u => u.name.givenName === 'Eva' && u.emails[0].value === 'eva@x.example' && u.emails[0].primary],
    ['name as an object leaves its other parts', { op: 'replace', path: 'name', value: { givenName: 'Evie' } }, u => u.name.givenName === 'Evie' && u.name.familyName === 'Lunde'],
    ['Add of another address', { op: 'Add', path: 'emails', value: [{ value: 'home@x.example', type: 'home' }] }, u => u.emails.length === 2 && u.emails[0].primary && !u.emails[1].primary],
    ['…the same one again changes nothing', { op: 'Add', path: 'emails', value: [{ value: 'HOME@x.example', type: 'home' }] }, u => u.emails.length === 2],
    ['…made primary: there is one primary', { op: 'replace', path: 'emails[type eq "home"].primary', value: 'True' }, u => u.emails.filter(e => e.primary).length === 1 && u.emails.find(e => e.primary).type === 'home'],
    ['an address by its value', { op: 'replace', path: 'emails[value eq "home@x.example" and type eq "home"].value', value: 'h@x.example' }, u => u.emails.some(e => e.value === 'h@x.example')],
    ['Remove of one address by its type', { op: 'Remove', path: 'emails[type eq "home"]' }, u => u.emails.length === 1 && u.emails[0].type === 'work'],
    ['Replace of a kind of address not there yet makes it', { op: 'Replace', path: 'emails[type eq "other"].value', value: 'o@x.example' }, u => u.emails.length === 2 && u.emails[1].type === 'other'],
    ['Remove of the entries a value names', { op: 'Remove', path: 'emails', value: [{ value: 'o@x.example' }] }, u => u.emails.length === 1],
    ['replace of the whole list', { op: 'replace', path: 'emails', value: [{ value: 'a@x.example', primary: true }, { value: 'b@x.example', primary: true }] }, u => u.emails.length === 2 && u.emails.filter(e => e.primary).length === 1],
    ['Remove of the whole list', { op: 'remove', path: 'emails' }, u => u.emails.length === 0],
    ['Remove of externalId', { op: 'Remove', path: 'externalId' }, u => u.externalId === ''],
    ['null is the same as removed', { op: 'replace', path: 'name.familyName', value: null }, u => u.name.familyName === ''],
    ['Replace of userName', { op: 'Replace', path: 'userName', value: 'evie@x.example' }, u => u.userName === 'evie@x.example'],
  ];
  for (const [n, op, check] of forms) { const r = await patch(op); ok('PATCH: ' + n, r.status === 200 && r.body.id === eve.id && check(kept()), J([r, kept()])); }
  const before = J(kept()), wrote = p.store.log.length;
  ok('PATCH of what Vdex does not keep is a 200 that writes nothing', (await patch({ op: 'Add', path: 'nickName', value: 'Babs' }, { op: 'Replace', path: 'displayName', value: 'E' }, { op: 'Replace', path: URN.ext + ':employeeNumber', value: '1' }, { op: 'add', path: 'name.middleName', value: 'X' }, { op: 'add', path: 'phoneNumbers[type eq "work"].value', value: '1' })).status === 200 && p.store.log.length === wrote && J(kept()) === before);
  const bads = [
    ['noTarget', { op: 'remove' }], ['noTarget', { op: 'replace', path: 'emails[value eq "nobody@x.example"].type', value: 'work' }],
    ['invalidPath', { op: 'replace', path: 'emails[type eq "work"', value: 'x' }], ['invalidPath', { op: 'replace', path: 'emails[type sw "w"].value', value: 'x' }], ['invalidPath', { op: 'replace', path: 'active.value', value: true }], ['invalidPath', { op: 'replace', path: 7, value: true }], ['invalidPath', { op: 'replace', path: 'name[type eq "x"].givenName', value: 'x' }],
    ['mutability', { op: 'replace', path: 'id', value: 'x' }], ['mutability', { op: 'remove', path: 'userName' }], ['mutability', { op: 'Remove', path: 'active' }],
    ['invalidValue', { op: 'replace', path: 'active', value: 'maybe' }], ['invalidValue', { op: 'replace', path: 'active' }], ['invalidValue', { op: 'replace', value: 'x' }], ['invalidValue', { op: 'replace', path: 'userName', value: '' }], ['invalidValue', { op: 'replace', path: 'emails[type eq "work"]', value: 'x@x.example' }],
    ['invalidSyntax', { op: 'move', path: 'active', value: true }], ['invalidSyntax', 'active'],
  ];
  for (const [type, op] of bads) { const r = await patch({ op: 'replace', path: 'active', value: false }, op); ok(`PATCH refused as ${type}: ${J(op).slice(0, 70)}, and none of its operations is done`, isErr(r, 400, type) && J(kept()) === before && p.store.log.length === wrote, J(r)); }
  ok('…as are no operations, too many, and another schema', isErr(await patch(), 400, 'invalidSyntax') && isErr(await patch(...Array(101).fill({ op: 'replace', path: 'active', value: true })), 400, 'invalidSyntax') && isErr(await p.req('PATCH', at, { schemas: [URN.user], Operations: [{ op: 'replace', path: 'active', value: false }] }), 400, 'invalidSyntax'));
  ok('PATCH to a userName someone else has is a 409', isErr(await patch({ op: 'replace', path: 'userName', value: 'Fay@x.example' }), 409, 'uniqueness'));

  /* ---- two at once ---- */
  const both = await Promise.all([patch({ op: 'replace', path: 'active', value: false }), patch({ op: 'replace', path: 'name.givenName', value: 'Eve' }), patch({ op: 'replace', path: 'externalId', value: 'E2' })]);
  ok('changes made at the same moment are all kept', both.every(r => r.status === 200) && kept().active === false && kept().name.givenName === 'Eve' && kept().externalId === 'E2' && p.store.log.filter(l => l.change === 'off').length >= 1, J(kept()));
  const twins = await Promise.all([1, 2, 3].map(() => p.req('POST', '/Users', { userName: 'twin@x.example' })));
  ok('…and one person asked for three times at once is made once', J(twins.map(r => r.status).sort()) === J([201, 409, 409]), J(twins.map(r => r.status)));
  const stuck = await M.scim({ method: 'PUT', path: at, search: '', base: 'https://x', type: TYPE, body: JSON.stringify(full) }, { ...p.store, save: async () => ({ no: 'changed' }) });
  ok('…and one that never gets through is told to come back (503)', stuck.status === 503 && stuck.headers['Retry-After'] === '1' && stuck.body.status === '503', J(stuck));
  ok('a fault in the store is not hidden as a refusal of the provider\'s', await M.scim({ method: 'GET', path: '/Users', search: '', base: 'https://x', type: '', body: '' }, { find: async () => { throw new Error('storage'); } }).then(() => false, e => e.message === 'storage'));

  /* ---- what Vdex supports ---- */
  const spc = await w.req('GET', '/ServiceProviderConfig'), sch = await w.req('GET', '/schemas'), types = await w.req('GET', '/ResourceTypes');
  ok('ServiceProviderConfig: PATCH and filters (200 at most), a bearer token; no bulk, sorting, passwords or ETags', spc.status === 200 && spc.body.patch.supported && spc.body.filter.supported && spc.body.filter.maxResults === 200 && ['bulk', 'sort', 'etag', 'changePassword'].every(k => spc.body[k].supported === false) && spc.body.authenticationSchemes[0].type === 'oauthbearertoken', J(spc));
  const user = sch.body.Resources[0];
  ok('Schemas: the User alone, with what is kept and no more', sch.body.totalResults === 1 && user.id === URN.user && J(user.attributes.map(a => a.name)) === J(['userName', 'name', 'emails', 'active']) && user.attributes[0].required === true && user.attributes[0].uniqueness === 'server', J(sch));
  ok('ResourceTypes: User alone', types.body.totalResults === 1 && types.body.Resources[0].endpoint === '/Users' && types.body.Resources[0].schema === URN.user);
  ok('…each read by its own address too', (await w.req('GET', '/Schemas/' + URN.user)).body.id === URN.user && (await w.req('GET', '/Schemas/' + encodeURIComponent(URN.user))).status === 200 && (await w.req('GET', '/ResourceTypes/User')).body.id === 'User' && isErr(await w.req('GET', '/Schemas/urn:x'), 404) && isErr(await w.req('GET', '/ResourceTypes/%zz'), 404));
  ok('…and not filtered (403), nor written (405)', isErr(await w.req('GET', '/Schemas?filter=id%20eq%20%22x%22'), 403) && isErr(await w.req('POST', '/ServiceProviderConfig', {}), 405));
  ok('Groups: none, whatever is asked', (await w.req('GET', '/Groups?excludedAttributes=members&filter=displayName%20eq%20%22Crew%22')).body.totalResults === 0 && isErr(await w.req('GET', '/Groups/1?excludedAttributes=members'), 404));
  const g = []; for (const [m, x] of [['POST', '/Groups'], ['PUT', '/Groups/1'], ['PATCH', '/Groups/1'], ['DELETE', '/Groups/1']]) g.push(await w.req(m, x, {}));
  ok('…and writing one is a 501', g.every(r => isErr(r, 501)), J(g));
  ok('so are /Bulk, /Me and a search by POST', isErr(await w.req('POST', '/Bulk', {}), 501) && isErr(await w.req('GET', '/Me'), 501) && isErr(await w.req('POST', '/Users/.search', {}), 501) && isErr(await w.req('POST', '/.search', {}), 501));
  const m405 = await w.req('DELETE', '/Users');
  ok('another method is a 405 that says which are taken, another address a 404', isErr(m405, 405) && m405.headers.allow === 'GET, POST' && isErr(await w.req('GET', '/'), 404) && isErr(await w.req('GET', '/Users/a/b'), 404) && isErr(await w.req('GET', '/Printers'), 404));
  ok('a base address given with a slash at its end works (a double slash)', (await w.req('GET', '//Users')).status === 200);
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
