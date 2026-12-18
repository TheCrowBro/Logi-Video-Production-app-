// Vdex for Organisations: money split out of a booking and a person, and joined back (docs/organisations-design.md
// §8.2, §25.5). Money has a key of its own, so a member without it must hold records with no money in them at all:
// split() takes every field of MONEY_SPLIT out of a record, and join() takes money from the money part only. Money
// found in a core record is dropped and named, so a member without the Money key cannot plant a budget or a rate for
// others to take as real. Pure; nothing given is changed.
import { MONEY_SPLIT, CLIENT_SPLIT, FOREIGN, LIST_KIND, PRIVATE } from './proto.js';

const INERT = ['__proto__', 'constructor', 'prototype'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const rowId = r => (isObj(r) && typeof r.id === 'string' && r.id !== '' && !INERT.includes(r.id) ? r.id : null);
const privateOf = kind => (typeof kind === 'string' && has(PRIVATE, kind) ? PRIVATE[kind] : []);
const ruleOf = kind => (typeof kind === 'string' && has(MONEY_SPLIT, kind) ? MONEY_SPLIT[kind] : null);
const clientRule = kind => (typeof kind === 'string' && has(CLIENT_SPLIT, kind) ? CLIENT_SPLIT[kind] : null);
const NO_MONEY = { fields: [], rows: {} };
// The client part of what is left once the money is out (CLIENT_SPLIT; Contacts, 1.8.0): → { core, client }. A client
// alone (`whole`) has no core: all of them is the client part. Anyone else keeps the core, less the client fields, which
// make the client part with the record's id and time (none of them there: no client part). Kinds without a rule: as given.
function clientSplit(kind, core) {
  const rule = clientRule(kind);
  if (!rule || !isObj(core)) return { core, client: null };
  if (rule.whole.includes(core.kind)) return { core: null, client: { ...core } };
  const rest = {}, part = {};
  for (const k of Object.keys(core)) (rule.fields.includes(k) ? part : rest)[k] = core[k];
  if (!Object.keys(part).length) return { core: rest, client: null };
  return { core: rest, client: { ...(has(core, 'id') ? { id: core.id } : {}), ...part, ...(has(core, 'updatedAt') ? { updatedAt: core.updatedAt } : {}) } };
}

// split(kind, record) → { core, money, client }: the record in its parts, each sealed under a key of its own. money:
// null where the kind has none, or the record holds nothing to move. Its rows are { <list>: { <row id>: { <field>:
// value } } }. A row with no id cannot be matched again, so its money fields leave the core and go nowhere (the rows a
// form makes all have ids). client (CLIENT_SPLIT, a person only): null where the record holds nothing of a client; and
// core is null for a client alone, who has no core record at all.
export function split(kind, record) {
  const rule = ruleOf(kind);
  if (!rule || !isObj(record)) return { core: record, money: null, client: null };
  const m = moneySplit(rule, kind, record), c = clientSplit(kind, m.core);
  return { core: c.core, money: m.money, client: c.client };
}
function moneySplit(rule, kind, record) {
  const core = {}, money = {}, rows = {};
  const mine = privateOf(kind);
  for (const k of Object.keys(record)) {
    if (INERT.includes(k) || mine.includes(k)) continue;                    // PRIVATE: kept on the device, never sealed
    if (rule.fields.includes(k)) { money[k] = record[k]; continue; }
    if (has(rule.rows, k) && Array.isArray(record[k])) {
      const fields = rule.rows[k], kept = {};
      core[k] = record[k].map(row => {
        if (!isObj(row) || !fields.some(f => has(row, f))) return row;
        const rest = {}, part = {};
        for (const f of Object.keys(row)) if (!INERT.includes(f)) (fields.includes(f) ? part : rest)[f] = row[f];
        const id = rowId(row); if (id !== null) kept[id] = part;
        return rest;
      });
      if (Object.keys(kept).length) rows[k] = kept;
      continue;
    }
    core[k] = record[k];
  }
  if (Object.keys(rows).length) money.rows = rows;
  return { core, money: Object.keys(money).length ? money : null };
}

// join(kind, core, money, client) → { record, dropped }. The record is the core without any money field, then the money
// part's fields and, for each row, its fields by the row's id. dropped: the money fields found in the core
// ('budget', 'hires.rate'), for the caller to report as a refusal of shape. With a client part (CLIENT_SPLIT): its
// fields go on the core, and client fields found in the core are dropped and named as money is (a device without the
// clients key cannot make anyone a client); with no core, a client alone is their client part, or nothing (null) where
// the part is not one of a client alone (what is left of someone whose crew card was deleted).
export function join(kind, core, money, client) {
  const rule = ruleOf(kind), cr = clientRule(kind);
  if (cr && core === null) {
    if (!isObj(client) || !cr.whole.includes(client.kind)) return { record: null, dropped: [] };
    return joinMoney(rule, kind, clean(client, kind), money);
  }
  if (cr && isObj(core)) {
    const j = joinMoney(rule, kind, core, money), dropped = [...j.dropped];
    if (!isObj(j.record)) return j;
    const record = {};
    for (const k of Object.keys(j.record)) { if (cr.fields.includes(k) && has(core, k)) { if (!dropped.includes(k)) dropped.push(k); continue; } record[k] = j.record[k]; }
    if (isObj(client)) { const part = clean(client, kind); for (const f of cr.fields) if (has(part, f)) record[f] = part[f]; if (Number(part.updatedAt) > (Number(record.updatedAt) || 0)) record.updatedAt = part.updatedAt; }
    return { record, dropped };
  }
  return joinMoney(rule, kind, core, money);
}
// A client part as it may be taken: no money field (that is the money part's), nothing private, nothing inert.
const clean = (client, kind) => { const out = {}, rule = ruleOf(kind) || NO_MONEY, mine = privateOf(kind); for (const k of Object.keys(client)) if (!INERT.includes(k) && !mine.includes(k) && !rule.fields.includes(k) && !has(rule.rows, k)) out[k] = client[k]; return out; };
function joinMoney(rule, kind, core, money) {
  if (!rule || !isObj(core)) return { record: core, dropped: [] };
  const record = {}, dropped = [], part = isObj(money) ? money : {}, moneyRows = isObj(part.rows) ? part.rows : {};
  const drop = name => { if (!dropped.includes(name)) dropped.push(name); };
  const mine = privateOf(kind);
  for (const k of Object.keys(core)) {
    if (INERT.includes(k) || mine.includes(k)) continue;                    // PRIVATE: no device sends one; one that came is not taken
    if (rule.fields.includes(k)) { drop(k); continue; }
    if (has(rule.rows, k) && Array.isArray(core[k])) {
      const fields = rule.rows[k], from = has(moneyRows, k) && isObj(moneyRows[k]) ? moneyRows[k] : {};
      record[k] = core[k].map(row => {
        if (!isObj(row)) return row;
        const out = {};
        for (const f of Object.keys(row)) { if (INERT.includes(f)) continue; if (fields.includes(f)) drop(k + '.' + f); else out[f] = row[f]; }
        const id = rowId(row), mine = id !== null && has(from, id) && isObj(from[id]) ? from[id] : null;
        if (mine) for (const f of fields) if (has(mine, f)) out[f] = mine[f];
        return out;
      });
      continue;
    }
    record[k] = core[k];
  }
  for (const f of rule.fields) if (has(part, f)) record[f] = part[f];
  return { record, dropped };
}

// The fields a device cannot see into (FOREIGN: a booking's crew, kit and venue; a log's booking), put back as they
// were before an edit, whatever a form wrote, for every page of `scopes` the device lacks. `before`: the copy before
// the edit; with none (a record made new on this device) the record is returned as it is.
// A booking's crewStatus and crewCall are keyed by crew ids and by the ids of its own hire rows (js/workflow.js).
// The hire rows are the booking's own, so on a device without Crew only the entries that are not a hire row's are
// put back: what the member set for a hired person stands, and a deleted hire row's entries go with it.
const HIRE_KEYED = { booking: ['crewStatus', 'crewCall'] };
const hireIds = (...copies) => new Set(copies.flatMap(c => (Array.isArray(c.hires) ? c.hires : []).map(rowId).filter(id => id !== null)));
export function foreign(kind, record, before, scopes) {
  const rule = typeof kind === 'string' && has(FOREIGN, kind) ? FOREIGN[kind] : null;
  if (!rule || !isObj(record) || !isObj(before)) return record;
  const held = Array.isArray(scopes) ? scopes : [], out = { ...record }, own = has(HIRE_KEYED, kind) ? HIRE_KEYED[kind] : [];
  for (const scope of Object.keys(rule)) {
    if (held.includes(scope)) continue;
    for (const f of rule[scope]) {
      if (!own.includes(f)) { if (has(before, f)) out[f] = before[f]; else delete out[f]; continue; }
      const hires = hireIds(record, before), was = has(before, f) && isObj(before[f]) ? before[f] : {}, now = has(record, f) && isObj(record[f]) ? record[f] : {}, map = {};
      for (const k of Object.keys(was)) if (!INERT.includes(k) && !hires.has(k)) map[k] = was[k];
      for (const k of Object.keys(now)) if (!INERT.includes(k) && hires.has(k)) map[k] = now[k];
      if (has(before, f) || Object.keys(map).length) out[f] = map; else delete out[f];
    }
  }
  return keepRowLinks(kind, out, before, held);
}
// The rows of a list in a record that each keep a link to a record of another scope (Contacts, 1.8.0): a stakeholder
// row picked from client contacts keeps the contact's id (contactId) and the name it was linked as (linkedAs). A device
// without that scope cannot see the contact: its rows carry no link it made, and each row keeps the link it had, found
// by its name (rows have no ids; the link counts only while the row's name is the name it was linked as, so the name
// is what a link is matched by: each row of the record takes the first unused row before that was linked as its name).
// A row renamed there has no link, as it would have none anyway; one removed takes its link with it.
const ROW_LINKS = { booking: { clients: { list: 'stakeholders', fields: ['contactId', 'linkedAs'], as: 'linkedAs', by: 'name' } } };
function keepRowLinks(kind, record, before, held) {
  const rules = has(ROW_LINKS, kind) ? ROW_LINKS[kind] : null;
  if (!rules) return record;
  let out = record;
  for (const scope of Object.keys(rules)) {
    if (held.includes(scope)) continue;
    const r = rules[scope], now = Array.isArray(out[r.list]) ? out[r.list] : null;
    if (!now) continue;
    const was = (Array.isArray(before[r.list]) ? before[r.list] : []).filter(x => isObj(x) && typeof x[r.as] === 'string' && r.fields.some(f => has(x, f))), used = new Set();
    const rows = now.map(row => {
      if (!isObj(row)) return row;
      const bare = {}; for (const k of Object.keys(row)) if (!INERT.includes(k) && !r.fields.includes(k)) bare[k] = row[k];
      const at = was.findIndex((x, i) => !used.has(i) && x[r.as] === row[r.by]);
      if (at >= 0) { used.add(at); for (const f of r.fields) if (has(was[at], f)) bare[f] = was[at][f]; }
      return r.fields.every(f => (has(bare, f) ? has(row, f) && row[f] === bare[f] : !has(row, f))) ? row : bare;   // (unchanged: the row as it was)
    });
    if (rows.some((x, i) => x !== now[i])) out = { ...out, [r.list]: rows };
  }
  return out;
}

// The money fields of each row (MONEY_SPLIT rows) that `from` holds and `record` does not, put back by the row's id.
// For the costs an older Vdex kept in an item's own record before its money part (B3: gear.log[].cost): they stay
// there, as they were, until a device with Money moves them. Pure; a row of `from` that is gone from `record` is not
// brought back.
export function keepRows(kind, record, from) {
  const rule = ruleOf(kind); if (!rule || !isObj(record) || !isObj(from)) return record;
  let out = record;
  for (const list of Object.keys(rule.rows)) {
    if (!Array.isArray(record[list]) || !Array.isArray(from[list])) continue;
    const was = new Map(from[list].map(r => [rowId(r), r]).filter(([id]) => id !== null)), fields = rule.rows[list];
    const rows = record[list].map(r => { const o = rowId(r) !== null ? was.get(rowId(r)) : null; if (!isObj(o)) return r; const add = fields.filter(f => has(o, f) && !has(r, f)); return add.length ? { ...r, ...Object.fromEntries(add.map(f => [f, o[f]])) } : r; });
    if (rows.some((r, i) => r !== record[list][i])) out = { ...out, [list]: rows };
  }
  return out;
}

export const kindOfList = list => (typeof list === 'string' && has(LIST_KIND, list) ? LIST_KIND[list] : null);
export const listOfKind = kind => Object.keys(LIST_KIND).find(list => LIST_KIND[list] === kind) || null;
