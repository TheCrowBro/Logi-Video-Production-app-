// Stand-ins for the two identity providers that keep a team's list of people over SCIM (B6, Part C): they send what
// Okta's and Entra's own documents show them sending, in the same order and form, and stop where the real one would
// (an answer it cannot use throws). No network: `send(method, path, { type, body })` → { status, headers, body } is given:
//   direct(M, store, { base })          straight to scim() in cloudflare/org/scim-proto.mjs, over a store
//   (a spec with the whole Worker gives one that calls org.fetch with the token)
// memoryStore({ max }) is a store in memory with the contract that file states. Its log says what it was told.
const crypto = require('crypto');
const U = 'urn:ietf:params:scim:schemas:core:2.0:User', ENT = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User', P = 'urn:ietf:params:scim:api:messages:2.0:PatchOp', L = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const TYPE = 'application/scim+json';

function memoryStore({ max = 5000, clock = { t: Date.UTC(2026, 11, 22, 9) } } = {}) {
  const rows = new Map(), log = []; let n = 0;
  const later = () => new Promise(r => setImmediate(r)); // the real one seals and opens between reading and writing
  const copy = r => r && { ...r, u: JSON.parse(JSON.stringify(r.u)) };
  const taken = (key, but) => [...rows.values()].some(r => r.key === key && r.id !== but);
  return {
    rows, log, clock,
    async get(id) { await later(); return copy(rows.get(id)) || null; },
    async find({ key, ext, skip, take }) {
      await later();
      const all = [...rows.values()].filter(r => (key === undefined || r.key === key) && (ext === undefined || r.u.externalId === ext)).sort((a, b) => a.at - b.at || a.n - b.n);
      return { total: all.length, rows: all.slice(skip, skip + take).map(copy) };
    },
    async create(u, f) {
      await later();
      if (taken(f.key)) return { no: 'exists' };
      if (rows.size >= max) return { no: 'full' };
      const at = clock.t += 1000, row = { id: crypto.randomUUID(), u: copy({ u }).u, key: f.key, rev: 1, at, upd: at, n: n++ };
      rows.set(row.id, row); log.push({ do: 'create', id: row.id, ...f }); return copy(row);
    },
    async save(was, u, f) {
      await later();
      const row = rows.get(was.id); if (!row) return { no: 'gone' };
      if (row.rev !== was.rev) return { no: 'changed' };
      if (taken(f.key, row.id)) return { no: 'exists' };
      Object.assign(row, { u: copy({ u }).u, key: f.key, rev: row.rev + 1, upd: clock.t += 1000 }); log.push({ do: 'save', id: row.id, ...f }); return copy(row);
    },
    async remove(was, f) {
      await later();
      const row = rows.get(was.id); if (!row) return false;
      if (row.rev !== was.rev) return { no: 'changed' };
      rows.delete(row.id); log.push({ do: 'remove', id: row.id, ...f }); return true;
    },
  };
}
// Through JSON both ways, as the network does. `trace` keeps every exchange.
const direct = (M, store, { base = 'https://vdex.crowmade.app/org/scim/v2/' + '0'.repeat(32), trace = [] } = {}) => Object.assign(async (method, path, { type = '', body } = {}) => {
  const at = path.indexOf('?'), res = M.toResponse(await M.scim({ method, path: at < 0 ? path : path.slice(0, at), search: at < 0 ? '' : path.slice(at), type, body: body === undefined ? '' : body, base }, store));
  const text = await res.text(), out = { status: res.status, headers: Object.fromEntries(res.headers), body: text ? JSON.parse(text) : null };
  trace.push({ method, path, sent: body, ...out }); return out;
}, { trace });

/* what either provider needs of every answer */
const stop = (who, why, r) => { throw new Error(who + ' stops: ' + why + ' — ' + JSON.stringify(r).slice(0, 400)); };
function client(who, send) {
  const json = body => ({ type: TYPE + '; charset=utf-8', body: JSON.stringify(body) });
  const ask = async (method, path, body) => {
    const r = await send(method, path, body === undefined ? {} : json(body));
    if (r.status !== 204 && !String(r.headers['content-type']).startsWith(TYPE)) stop(who, 'not ' + TYPE, r);
    return r;
  };
  const list = r => {
    if (r.status !== 200 || !r.body.schemas.includes(L)) stop(who, 'not a list', r);
    for (const k of ['totalResults', 'startIndex', 'itemsPerPage']) if (!Number.isInteger(r.body[k])) stop(who, k + ' is not a whole number', r);
    if (!Array.isArray(r.body.Resources)) stop(who, 'no Resources', r);
    return r.body;
  };
  const person = (r, ...ok) => { if (!ok.includes(r.status)) stop(who, 'status ' + r.status, r); if (!r.body || typeof r.body.id !== 'string' || !r.body.id) stop(who, 'a person with no id', r); return r.body; };
  return { ask, list, person };
}
const eq = (attr, v) => encodeURIComponent(`${attr} eq "${v}"`);

// Okta. A person assigned to the app is looked up by userName, then made or taken over; a profile change is a GET and a
// PUT of the whole; an unassigned person is switched off, never deleted. `patch`: apps from its catalogue switch people
// off by a PATCH with no path; an app made with its wizard does that by PUT too.
function okta(send, { patch = true } = {}) {
  const c = client('Okta', send);
  const body = p => ({
    schemas: [U], userName: p.userName, name: { givenName: p.givenName, familyName: p.familyName }, emails: [{ primary: true, value: p.email || p.userName, type: 'work' }],
    displayName: p.givenName + ' ' + p.familyName, locale: 'en-US', externalId: p.externalId, groups: [], password: '1mz050nq', active: true,
  });
  const change = async (id, more) => { const now = c.person(await c.ask('GET', '/Users/' + id), 200); return c.person(await c.ask('PUT', '/Users/' + id, { ...now, ...more }), 200); };
  const active = async (id, v) => (patch ? c.person(await c.ask('PATCH', '/Users/' + id, { schemas: [P], Operations: [{ op: 'replace', value: { active: v } }] }), 200) : change(id, { active: v }));
  return {
    ...c, change,
    test: async () => c.list(await c.ask('GET', '/Users?startIndex=1&count=2')),
    find: async userName => c.list(await c.ask('GET', '/Users?filter=' + eq('userName', userName) + '&startIndex=1&count=100')),
    async assign(p) {
      const there = (await this.find(p.userName)).Resources[0];
      return there ? c.person(await c.ask('PUT', '/Users/' + there.id, { ...body(p), id: there.id }), 200) : c.person(await c.ask('POST', '/Users', body(p)), 201);
    },
    unassign: id => active(id, false), reassign: id => active(id, true),
    async importAll(count = 100) { const out = []; for (let at = 1; ;) { const l = c.list(await c.ask('GET', `/Users?startIndex=${at}&count=${count}`)); out.push(...l.Resources); at += l.Resources.length; if (!l.Resources.length || out.length >= l.totalResults) return out; } },
  };
}

// Entra. The matching attribute is asked for (a made-up one on Test Connection), then a POST, or a PATCH of what differs;
// switched off by a PATCH, and deleted 30 days after it is deleted there. `flag`: with aadOptscim062020 in the address
// it sends what the standard says (small letters, true booleans, several values with no path); without, "Replace" and "False".
function entra(send, { flag = false, match = 'externalId' } = {}) {
  const c = client('Entra', send), op = o => (flag ? o : o[0].toUpperCase() + o.slice(1));
  const body = p => ({
    schemas: [U, ENT], externalId: p.externalId, userName: p.userName, active: true, emails: [{ primary: true, type: 'work', value: p.email || p.userName }], meta: { resourceType: 'User' },
    name: { formatted: p.givenName + ' ' + p.familyName, familyName: p.familyName, givenName: p.givenName }, roles: [], [ENT]: { employeeNumber: '701984', department: 'Post' },
  });
  const patch = async (id, Operations) => { const r = await c.ask('PATCH', '/Users/' + id, { schemas: [P], Operations }); if (r.status === 204) return null; return c.person(r, 200); };
  return {
    ...c, patch,
    async test() { for (const a of ['userName', 'externalId']) { const l = c.list(await c.ask('GET', '/Users?filter=' + eq(a, crypto.randomUUID()))); if (l.totalResults) stop('Entra', 'someone nobody made', l); } const s = c.list(await c.ask('GET', '/Schemas')); if (!s.Resources.some(x => x.id === U)) stop('Entra', 'no User schema', s); return true; },
    find: async (v, by = match) => c.list(await c.ask('GET', '/Users?filter=' + eq(by, v))),
    async sync(p) {
      const there = (await this.find(p[match])).Resources[0]; if (!there) return c.person(await c.ask('POST', '/Users', body(p)), 201);
      const n = there.name || {}, mail = ((there.emails || []).find(e => e.type === 'work') || {}).value, want = p.email || p.userName, ops = [], rest = {};
      if (there.userName !== p.userName) ops.push({ op: op('replace'), path: 'userName', value: p.userName });
      if (mail !== want) ops.push({ op: op(mail ? 'replace' : 'add'), path: 'emails[type eq "work"].value', value: want });
      for (const [k, v, had] of [['name.givenName', p.givenName, n.givenName], ['name.familyName', p.familyName, n.familyName], ['externalId', p.externalId, there.externalId]]) if (v !== had) { if (flag) rest[k] = v; else ops.push({ op: had ? 'Replace' : 'Add', path: k, value: v }); }
      if (Object.keys(rest).length) ops.push({ op: 'replace', value: { ...rest, [ENT + ':employeeNumber']: '701985' } });
      return ops.length ? patch(there.id, ops) : there;
    },
    disable: id => patch(id, [{ op: op('replace'), path: 'active', value: flag ? false : 'False' }]),
    enable: id => patch(id, [{ op: op('replace'), path: 'active', value: flag ? true : 'True' }]),
    async drop(id) { const r = await c.ask('DELETE', '/Users/' + id); if (r.status !== 204) stop('Entra', 'status ' + r.status, r); },
  };
}
module.exports = { memoryStore, direct, okta, entra, URN: { user: U, ext: ENT, patch: P, list: L }, TYPE };
