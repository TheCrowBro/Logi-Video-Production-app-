// Vdex for Organisations: money split out of a booking and a person, and joined back (docs/organisations-design.md
// §8.2, §25.5). Money has a key of its own, so a member without it must hold records with no money in them at all:
// split() takes every field of MONEY_SPLIT out of a record, and join() takes money from the money part only. Money
// found in a core record is dropped and named, so a member without the Money key cannot plant a budget or a rate for
// others to take as real. Pure; nothing given is changed.
import { MONEY_SPLIT, FOREIGN, LIST_KIND, PRIVATE } from './proto.js';

const INERT = ['__proto__', 'constructor', 'prototype'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const rowId = r => (isObj(r) && typeof r.id === 'string' && r.id !== '' && !INERT.includes(r.id) ? r.id : null);
const privateOf = kind => (typeof kind === 'string' && has(PRIVATE, kind) ? PRIVATE[kind] : []);
const ruleOf = kind => (typeof kind === 'string' && has(MONEY_SPLIT, kind) ? MONEY_SPLIT[kind] : null);

// split(kind, record) → { core, money }. money: null where the kind has none, or the record holds nothing to move.
// Its rows are { <list>: { <row id>: { <field>: value } } }. A row with no id cannot be matched again, so its money
// fields leave the core and go nowhere (the rows a form makes all have ids).
export function split(kind, record) {
  const rule = ruleOf(kind);
  if (!rule || !isObj(record)) return { core: record, money: null };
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

// join(kind, core, money) → { record, dropped }. The record is the core without any money field, then the money
// part's fields and, for each row, its fields by the row's id. dropped: the money fields found in the core
// ('budget', 'hires.rate'), for the caller to report as a refusal of shape.
export function join(kind, core, money) {
  const rule = ruleOf(kind);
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
