#!/usr/bin/env node
// Stamps a deploy: writes the commit into js/version.js (BUILD, BUILT) and sw.js (cache name), and regenerates the
// service worker's two file lists from the tree (SHELL, and ORG_SHELL: the files of Vdex for Organisations, which only
// a device in a team keeps offline), so every deploy is one versioned set of files and installed apps notice
// it. The workflows run this before publishing; the repository itself stays unstamped ("dev"). Exits with 1, having
// written nothing, when a line it stamps cannot be found.
// The commit is the last one that changed anything the website is made of (lastChange, below), not simply today's: a
// deploy that changed only a test or a document is then the same build to the byte, and nobody is asked to reload for it.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, ROOT_FILES, DIRS, WORKER_ROUTES } from './site-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
// What the website is made of: its files and the tools that build it. → { sha, day } of the last commit up to `from`
// that changed any of it, or null (the caller then takes `from` itself, with today's date) unless that is certain: the
// files here must be that commit's to the letter, with none git does not know. So a changed file never goes out under
// an old number. No git, no history, or a number that is no commit: null too.
const MADE_OF = [...PAGES, ...ROOT_FILES, ...DIRS, '.well-known', 'sw.js', ...['stamp-build', 'stage-site', 'site-files', 'strip-comments'].map(t => `tools/${t}.mjs`)];
const lastChange = from => {
  try {
    const last = /^[0-9a-f]{40}$/.test(from) && git('log', '-1', '--format=%H', from, '--', ...MADE_OF);
    if (!last || git('ls-files', '--others', '--', ...MADE_OF)) return null;
    git('diff', '--quiet', last, '--', ...MADE_OF); // (throws when something differs)
    return { sha: last, day: new Date(git('show', '-s', '--format=%cI', last)).toISOString().slice(0, 10) };
  } catch { return null; }
};
let sha = process.env.BUILD_SHA || process.env.GITHUB_SHA || '';
if (!sha) { try { sha = git('rev-parse', 'HEAD'); } catch { sha = Date.now().toString(36); } }
const last = lastChange(sha), build = (last ? last.sha : sha).slice(0, 7), built = last ? last.day : new Date().toISOString().slice(0, 10);

const walk = dir => readdirSync(dir).sort().flatMap(n => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const rel = p => path.relative(root, p).split(path.sep).join('/');
const files = [...PAGES, ...ROOT_FILES, ...DIRS.flatMap(d => walk(path.join(root, d)).map(rel))].filter(p => !/(^|\/)\./.test(p)); // tools/site-files.mjs
// Vdex for Organisations: everything under js/org/, the Team page, the zip writer and the organisation's own pages
// (every page named org-….html). These are left out of SHELL and listed in ORG_SHELL, so no file is in both lists
// (sw.js says what each is for).
const isOrg = p => /^(js\/org\/|org-[a-z-]+\.html$|(js\/pages\/team\.js|js\/zip-write\.js)$)/.test(p);
const shell = ['./', ...files.filter(p => !isOrg(p))], orgShell = files.filter(isOrg);
const listed = (name, list) => `const ${name} = [\n  ${list.map(s => `'${s}'`).join(', ')},\n];`;

// Each stamp has to land. A pattern that no longer finds its line (the file was reshaped) would otherwise publish a
// build without its number, or with a stale offline list, and say nothing: so that stops here, before either file is
// written, with a non-zero exit that fails the workflow step.
const missed = [];
const swap = (text, file, what, pattern, value) => { if (!pattern.test(text)) { missed.push(`${what} in ${file}`); return text; } return text.replace(pattern, () => value); };
const vPath = path.join(root, 'js', 'version.js');
let v = readFileSync(vPath, 'utf8');
v = swap(v, 'js/version.js', 'the BUILD line', /export const BUILD = '[^']*';/, `export const BUILD = '${build}';`);
v = swap(v, 'js/version.js', 'the BUILT line', /export const BUILT = '[^']*';/, `export const BUILT = '${built}';`);
const swPath = path.join(root, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
sw = swap(sw, 'sw.js', 'the BUILD line', /const BUILD = '[^']*';/, `const BUILD = '${build}';`);
sw = swap(sw, 'sw.js', 'the SHELL list', /const SHELL = \[[\s\S]*?\n\];/, listed('SHELL', shell));
sw = swap(sw, 'sw.js', 'the ORG_SHELL list', /const ORG_SHELL = \[[\s\S]*?\n\];/, listed('ORG_SHELL', orgShell));
sw = swap(sw, 'sw.js', 'the WORKER_ROUTES list', /const WORKER_ROUTES = \[[^\]]*\];/, `const WORKER_ROUTES = [${WORKER_ROUTES.map(r => `'${r}'`).join(', ')}];`);
if (missed.length) { console.error(`stamp-build: could not find ${missed.join(', ')}. Nothing was stamped.`); process.exit(1); }
writeFileSync(vPath, v);
writeFileSync(swPath, sw);
console.log(`Stamped build ${build} (${built}); ${shell.length} files in the offline set, and ${orgShell.length} more for a device in a team.`);
