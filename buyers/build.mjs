#!/usr/bin/env node
// Vdex Buyers' own copies of the licence code library and the public keys built into Vdex, as plain scripts for its
// window (which loads nothing from outside the app): desktop/licence-codes.js → buyers/app/vendor/licence-codes.js
// (window.Codes) and desktop/licence-keys.json → buyers/app/vendor/licence-keys.js (window.VDEX_KEYS). Run it after
// changing either. `--check` fails if the copies are out of date (spec 403 and the build workflow run it).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const HEAD = '// Made by buyers/build.mjs from desktop/%s. Do not edit: run node buyers/build.mjs.\n';
export function vendor() {
  const lib = readFileSync(join(root, 'desktop/licence-codes.js'), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts have CRLF
  const keys = JSON.parse(readFileSync(join(root, 'desktop/licence-keys.json'), 'utf8'));
  return {
    'app/vendor/licence-codes.js': HEAD.replace('%s', 'licence-codes.js') + "window.Codes = (() => { const module = { exports: {} };\n" + lib + 'return module.exports; })();\n',
    'app/vendor/licence-keys.js': HEAD.replace('%s', 'licence-keys.json') + `window.VDEX_KEYS = Object.freeze(${JSON.stringify(keys)});\n`,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stale = [];
  for (const [f, text] of Object.entries(vendor())) {
    let now = ''; try { now = readFileSync(join(here, f), 'utf8'); } catch { /* not made yet */ }
    if (now.replace(/\r\n/g, '\n') === text) continue;
    if (process.argv.includes('--check')) stale.push(f); else { writeFileSync(join(here, f), text); console.log('Wrote buyers/' + f); }
  }
  if (stale.length) { console.error('Out of date (run node buyers/build.mjs): ' + stale.map(f => 'buyers/' + f).join(', ')); process.exit(1); }
}
