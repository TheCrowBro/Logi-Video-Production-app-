#!/usr/bin/env node
// Copies only the files the public website needs into a folder for publishing, never the Android, iPhone (apple/),
// desktop, test, docs or store sources (the deploy used to publish the whole repository, signing-key file included).
//   node tools/stage-site.mjs site                       → the GitHub Pages copy
//   node tools/stage-site.mjs cloudflare/site --cloudflare → the vdex.crowmade.app copy, plus the _headers and
//                                                          _redirects files Cloudflare reads
// With --no-comments the copied scripts and stylesheets lose their comments (tools/strip-comments.mjs).
// With --cloudflare, each page's Content-Security-Policy header is copied from that page's own <meta> tag, so the two
// can never drift apart; frame-ancestors is added because it only works as a header. Run after tools/stamp-build.mjs,
// so the copied js/version.js and sw.js carry this build.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, HELD, ROOT_FILES, DIRS as WEB_DIRS, WORKER_ROUTES } from './site-files.mjs';
import { stripSite } from './strip-comments.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [dest, ...flags] = process.argv.slice(2);
if (!dest) { console.error('Usage: node tools/stage-site.mjs <folder> [--cloudflare] [--no-comments]'); process.exit(2); }
const out = path.resolve(root, dest);
if (out === root || !out.startsWith(root + path.sep)) { console.error('The folder must be inside the repository, and not the repository itself'); process.exit(2); }
const FILES = [...PAGES, ...ROOT_FILES, 'sw.js'];
const DIRS = [...WEB_DIRS, '.well-known'];
// A page at the top of the repository that is not in tools/site-files.mjs would silently never be published. One that is
// not to be published yet is named in HELD there, which must be true of the tree: it exists, and PAGES does not name it.
const unlisted = readdirSync(root).filter(f => f.endsWith('.html') && !PAGES.includes(f) && !HELD.includes(f));
if (unlisted.length) { console.error('Pages not in tools/site-files.mjs (add them to PAGES, or to HELD while they are not to be published): ' + unlisted.join(', ')); process.exit(1); }
const both = HELD.filter(f => PAGES.includes(f)), gone = HELD.filter(f => !existsSync(path.join(root, f)));
if (both.length) { console.error('Pages both held and published: ' + both.join(', ')); process.exit(1); }
if (gone.length) { console.error('Held pages that do not exist: ' + gone.join(', ')); process.exit(1); }

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of FILES) cpSync(path.join(root, f), path.join(out, f));
for (const d of DIRS) cpSync(path.join(root, d), path.join(out, d), { recursive: true }); // each must exist: a missing one is an error
// (Before anything reads the copied sw.js, and before the sums: those are of the files as published.)
if (flags.includes('--no-comments')) {
  const { done, left } = stripSite(out);
  console.log(`Took the comments out of ${done} files${left.length ? `; published as they are: ${left.join(', ')}` : ''}`);
}
// Everything the offline copy (the service worker's two file lists) asks for must be published, or installing it
// fails: SHELL for everyone, ORG_SHELL (the files of Vdex for Organisations) for a device in a team. And the two
// must stay apart: an organisation file in SHELL would be downloaded by everyone at every update, and a file in both
// lists would be kept by one rule and refused by the other.
const sw = readFileSync(path.join(out, 'sw.js'), 'utf8');
const listOf = name => { const m = sw.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`)); if (!m) { console.error(`sw.js has no ${name} list`); process.exit(1); } return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]).filter(f => f !== './'); };
const shell = listOf('SHELL'), orgShell = listOf('ORG_SHELL');
const missing = [...shell, ...orgShell].filter(f => !existsSync(path.join(out, f)));
if (missing.length) { console.error('The offline file list names files that are not published: ' + missing.join(', ')); process.exit(1); }
const isOrg = p => /^(js\/org\/|org-[a-z-]+\.html$|(js\/pages\/team\.js|js\/zip-write\.js)$)/.test(p); // as tools/stamp-build.mjs sorts them
const misplaced = [...shell.filter(isOrg), ...orgShell.filter(f => !isOrg(f) || shell.includes(f))];
if (misplaced.length) { console.error('Files on the wrong offline list (organisation files belong in ORG_SHELL, and nothing else does): ' + misplaced.join(', ')); process.exit(1); }
// The sum of every file of the offline copy but the pages (always fetched), from the files as published: an update then
// fetches only what changed (sw.js, 'install').
const SUMS_LINE = /^const SUMS = \{\};$/m;
if (!SUMS_LINE.test(sw)) { console.error('sw.js has no line "const SUMS = {};" to put the sums in'); process.exit(1); }
const sums = Object.fromEntries([...shell, ...orgShell].filter(f => !f.endsWith('.html')).map(f => [f, createHash('sha256').update(readFileSync(path.join(out, f))).digest('base64').slice(0, 16)]));
writeFileSync(path.join(out, 'sw.js'), sw.replace(SUMS_LINE, () => `const SUMS = ${JSON.stringify(sums)};`));
// Every local file a page or the manifest points at must be published too.
const refs = [...PAGES.flatMap(p => [...readFileSync(path.join(out, p), 'utf8').matchAll(/(?:href|src)="([^"#?]+)/g)].map(m => [p, m[1]])),
  ...JSON.parse(readFileSync(path.join(out, 'manifest.webmanifest'), 'utf8')).icons.map(i => ['manifest.webmanifest', i.src])];
const workerRoute = u => WORKER_ROUTES.some(r => (r.endsWith('/*') ? u.startsWith(r.slice(0, -1)) : u === r)); // answered by cloudflare/worker.mjs
const broken = refs.filter(([, u]) => !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u) && u !== './' && !workerRoute(u) && !existsSync(path.join(out, u.replace(/^\.\//, ''))));
if (broken.length) { console.error('Links to files that are not published: ' + broken.map(([p, u]) => `${p} → ${u}`).join(', ')); process.exit(1); }

if (flags.includes('--cloudflare')) {
  const csp = file => {
    const m = readFileSync(path.join(root, file), 'utf8').match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/);
    if (!m) throw new Error(`${file} has no Content-Security-Policy meta tag`);
    return `${m[1].trim().replace(/;$/, '')}; frame-ancestors 'none'`;
  };
  const rule = (p, headers) => `${p}\n${Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`;
  // no-transform: Cloudflare adds nothing to a page that says so (no Web Analytics beacon: Vdex has no analytics).
  const page = file => ({ 'Content-Security-Policy': csp(file), 'Cache-Control': 'no-cache, no-transform' });
  const headers = [
    '# Generated by tools/stage-site.mjs. A header named twice for one path is joined with a comma, so each',
    '# path gets its Content-Security-Policy from exactly one rule.',
    '',
    rule('/*', { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' }),
    rule('/', page('index.html')),
    ...PAGES.map(f => rule('/' + f, page(f))),
    // a client share link's page (B5a): the link's key is in its fragment; no referrer, never indexed, never kept by a cache
    rule('/client.html', { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cross-Origin-Opener-Policy': 'same-origin' }),
    rule('/sw.js', { 'Cache-Control': 'no-cache' }),
    rule('/manifest.webmanifest', { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' }),
    rule('/.well-known/assetlinks.json', { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }),
  ].join('\n');
  for (const line of headers.split('\n')) if (line.length > 2000) throw new Error('A _headers line is over Cloudflare\'s 2,000-character limit');
  writeFileSync(path.join(out, '_headers'), headers);
  // "/" shows index.html itself rather than redirecting, so the service worker's "./" and "index.html" are both plain 200s.
  writeFileSync(path.join(out, '_redirects'), '/ /index.html 200\n');
}
console.log(`Staged ${FILES.length} files and ${DIRS.length} folders into ${path.relative(root, out)}${flags.includes('--cloudflare') ? ' with _headers and _redirects' : ''}`);
