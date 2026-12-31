#!/usr/bin/env node
// A page still running the build before can fetch new files after a deploy: a section opened for the first time, the
// licence, the tutorials, every file of Vdex for Organisations. Such a file meets the start-up modules of the build
// the page started with, not this build's. So a module that is fetched after the start may take from a start-up module
// only names the baseline exports too (Vdex 1.6.0, whose start-up modules export exactly what the live 1.5.2 does), or
// reach a newer name through a namespace import behind a test of its own, with something to do when it is not there:
//     import * as store from './store.js';
//     const mine = store.personalDb ? store.personalDb() : store.db;
// A named import of a newer name ({ personalDb }) stops the whole file loading on such a page, and everything that
// imports it.
//
//   node tools/compat-any.mjs                  checks the repository against tests/fixtures/baseline-exports.json;
//                                              "no name beyond the 1.6.0 baseline", or each name and exit code 1
//   node tools/compat-any.mjs --write <commit> writes that file from a commit (done once, from 1.6.0; needs git)
//   ROOT=<folder> node tools/compat-any.mjs    checks another copy of the repository (a spec's scratch copy, which
//                                              has no tests folder: the fixture beside this tool is read then)
//
// It looks only at imports whose target is a start-up module of the baseline: what a later-fetched module takes from
// another later-fetched module comes from the same build as itself. Not published (tools/ is not part of the website).
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), root = path.resolve(process.env.ROOT || home);
const fixtureIn = dir => path.join(dir, 'tests', 'fixtures', 'baseline-exports.json');
const FIXTURE = existsSync(fixtureIn(root)) || process.argv[2] === '--write' ? fixtureIn(root) : fixtureIn(home);
// The names this build adds to start-up modules, which a later-fetched module may use behind a test of its own. A name
// that is not here is refused even when it is tested for, so that adding one is a decision somebody made.
const NEWER = {
  'js/store.js': ['personalDb', 'personalUpdatedAt', 'spaceShown', 'showSpace', 'can', 'updatePersonal', 'vaultRevision', 'blankDb', 'dropTeam', 'budgetAllowed'],
  'js/lock.js': ['onLock', 'orgKey'],
  'js/util.js': ['unpressed', 'moreButton', 'closeMore', 'openMore', 'holdDelete', 'icon'],
  'js/calendar.js': ['outlookSyncShown'],
  'js/native.js': ['http'],
  'js/crypto.js': ['squeezes'],
};
// Pages of their own: each loads its whole graph at its own start, from one build.
const ENTRY = /^js\/(app|crew-page|invoice-page|shared-page|signin-google|return|prepaint|prompter-screen)\.js$/;

// The names a module's text exports: declarations (also several on one line: export const a = 1, b = 2;), lists
// (export { a, b as c }) and re-exports with a list.
export function exportsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of text.matchAll(/^export\s*\{([^}]+)\}/gm)) m[1].split(',').forEach(x => { const n = x.trim().split(/\s+as\s+/).pop(); if (n) out.add(n); });
  for (const line of text.split('\n')) {
    const m = /^export\s+(?:const|let|var)\s+(.*)$/.exec(line); if (!m) continue;
    // each declarator starts the line or follows a comma at the top level of the statement (not inside brackets or a string)
    let depth = 0, quote = ''; const rest = m[1], starts = [0];
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === '\'' || c === '"' || c === '`') quote = c;
      else if (c === '/' && rest[i + 1] === '/') break;
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      else if (c === ',' && depth === 0) starts.push(i + 1);
      else if (c === ';' && depth === 0) break;
    }
    for (const s of starts) { const n = /^\s*([A-Za-z_$][\w$]*)\s*(=|;|,|$)/.exec(rest.slice(s)); if (n) out.add(n[1]); }
  }
  return out;
}
const walk = d => readdirSync(d).sort().flatMap(n => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });
const startupOf = html => [...new Set(['js/app.js', ...[...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1])])];

if (process.argv[2] === '--write') {
  const commit = process.argv[3]; if (!/^[0-9a-f]{7,40}$/.test(commit || '')) { console.error('Usage: node tools/compat-any.mjs --write <commit>'); process.exit(2); }
  const show = f => execFileSync('git', ['-C', root, 'show', `${commit}:${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const version = (/VERSION = '([^']+)'/.exec(show('js/version.js')) || [])[1] || '';
  const modules = Object.fromEntries(startupOf(show('index.html')).sort().map(f => [f, [...exportsOf(show(f))].sort()]));
  writeFileSync(FIXTURE, JSON.stringify({ about: 'The names each start-up module of the baseline exports. Written by tools/compat-any.mjs --write; read by it and by the specs. Not to be edited by hand.', baseline: version, commit, modules }, null, 1) + '\n');
  console.log(`Wrote ${path.relative(root, FIXTURE)}: ${Object.keys(modules).length} start-up modules of ${version} (${commit}).`);
  process.exit(0);
}

const base = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const src = f => readFileSync(path.join(root, f), 'utf8');
const startup = new Set(startupOf(src('index.html')));
const files = walk(path.join(root, 'js')).map(p => path.relative(root, p).split(path.sep).join('/'));
const bad = [];
for (const f of files) {
  if (startup.has(f) || ENTRY.test(f)) continue;
  const text = src(f), code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // import x from, import { a, b as c } from, import * as ns from, import x, { a } from; and export { a } from
  for (const m of code.matchAll(/^\s*(import|export)\s+([^'";]*?)\s+from\s+['"]([^'"]+)['"]/gm)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[3])), has = base.modules[target];
    if (!has) continue; // not a start-up module of the baseline: it comes from this file's own build
    const names = new Set(has), now = (() => { try { return exportsOf(src(target)); } catch { return new Set(); } })();
    const list = /\{([^}]*)\}/.exec(m[2]);
    if (list) for (const n of list[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)) if (!names.has(n)) bad.push(`${f}: { ${n} } from ${target} is not exported by the baseline`);
    const ns = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(m[2]);
    if (m[1] === 'export' && /^\*/.test(m[2].trim()) && !ns) continue; // export * from: takes whatever is there
    if (!ns) continue;
    const esc = ns[1].replace(/\$/g, '\\$');
    for (const u of new Set([...code.matchAll(new RegExp(`(?<![\\w$.])${esc}\\.([A-Za-z_$][\\w$]*)`, 'g'))].map(x => x[1]))) {
      if (names.has(u) || !now.has(u)) continue; // in the baseline; or no export at all (a typo is not this tool's to find)
      const listed = (NEWER[target] || []).includes(u);
      // tested for before it is used: `ns.name ?`, `ns.name &&`, `ns.name ||`, `ns.name?.(`, `typeof ns.name`, `'name' in ns`, `!ns.name`
      const tested = new RegExp(`(typeof\\s+|!\\s*)${esc}\\.${u}\\b|(?<![\\w$.])${esc}\\.${u}\\s*(\\?|&&|\\|\\|)|['"]${u}['"]\\s+in\\s+${esc}\\b`).test(code);
      if (!listed) bad.push(`${f}: ${ns[1]}.${u} (${target}) is not exported by the baseline, and is not on this tool's list of newer names`);
      else if (!tested) bad.push(`${f}: ${ns[1]}.${u} (${target}) is newer than the baseline and is used without a test for it (${ns[1]}.${u} ? … : …)`);
    }
  }
}
for (const line of bad) console.log(line);
console.log(bad.length ? `${bad.length} name${bad.length === 1 ? '' : 's'} beyond the ${base.baseline} baseline` : `no name beyond the ${base.baseline} baseline`, `(${startup.size} start-up modules now; ${Object.keys(base.modules).length} in the baseline, ${base.commit})`);
process.exit(bad.length ? 1 : 0);
