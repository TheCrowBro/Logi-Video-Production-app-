// The repository is public: only what is meant for everyone goes in it (B6, Part F). This guard fails when a folder of
// working papers kept elsewhere, or a file or line marked as not for publishing, reaches docs/ or the published site, or
// when a page other than the organisation's drafts carries their "not in force" banner. Reads files only.
const fs = require('fs'), path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const walk = (d, rel = '') => (fs.existsSync(path.join(ROOT, d, rel)) ? fs.readdirSync(path.join(ROOT, d, rel), { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' || e.name === '.git' ? [] : e.isDirectory() ? walk(d, path.join(rel, e.name)) : [path.join(d, rel, e.name).split(path.sep).join('/')])) : []);
// Written in two halves so that this file does not carry the marker it looks for.
const MARK = 'INTERNAL' + '-ONLY', FOLDER = 'so' + 'c2';
const BANNER = /Draft: not in force\./;
const inFolder = f => f.split('/').slice(0, -1).some(seg => seg.toLowerCase() === FOLDER), isMarked = t => t.includes(MARK);
const DRAFTS = ['org-terms.html', 'org-privacy.html', 'org-subprocessors.html'];   // the organisation's documents, drafts until the lawyer has finished them

(async () => {
  const { PAGES, HELD } = await import(path.join(ROOT, 'tools/site-files.mjs'));
  // What is published: the site's pages and folders (tools/stage-site.mjs), the pages held back for now
  // (HELD: anyone can read them here), and the documents in docs/.
  const site = [...PAGES, ...HELD, 'styles.css', 'sw.js', 'manifest.webmanifest', ...walk('js'), ...walk('icons'), ...walk('.well-known')].filter(f => fs.existsSync(path.join(ROOT, f)));
  const docs = walk('docs');
  const everything = walk('.');
  ok('the published files and docs/ are found', site.length > 20 && PAGES.length > 5 && docs.length > 3, `${site.length} site files, ${docs.length} docs`);
  const folder = everything.filter(inFolder);
  ok('no folder of working papers is anywhere in the repository', folder.length === 0, folder.slice(0, 5).join(', '));
  const text = f => /\.(html|m?js|cjs|css|md|json|jsonc|txt|svg|webmanifest)$/.test(f);
  const marked = [...site, ...docs].filter(text).filter(f => isMarked(read(f)));
  ok('no file and no line in docs/ or the site is marked as not for publishing', marked.length === 0, marked.join(', '));
  const named = [...site, ...docs].filter(f => f.split('/').some(seg => seg.toUpperCase().includes(MARK)));
  ok('…and no file there is named so', named.length === 0, named.join(', '));
  // The banner: allowed on the organisation's drafts (and named in the design and the guides that describe them), on
  // no other page of the site.
  const bannered = site.filter(f => /\.html$/.test(f) && BANNER.test(read(f)));
  ok('only the organisation\'s drafts carry the "not in force" banner', JSON.stringify(bannered.sort()) === JSON.stringify([...DRAFTS].sort()), bannered.join(', '));
  ok('…and each of them is in the site\'s pages, marked noindex', DRAFTS.every(f => PAGES.includes(f) && /<meta name="robots" content="noindex">/.test(read(f))));
  // The working copy of the design is kept outside the repository: nothing published points at it.
  const pointing = [...site, ...docs].filter(text).filter(f => /scratchpad\/|org-notes\//.test(read(f)));
  ok('nothing published or in docs/ points at working notes kept outside the repository', pointing.length === 0, pointing.join(', '));
  // The guard catches what it is for.
  ok('…and the checks catch a marked line and a working-papers folder, and pass a plain one', isMarked('a\n' + MARK + ': x\n') && !isMarked('a plain line') && inFolder('docs/' + FOLDER.toUpperCase() + '/x.md') && !inFolder('docs/x.md') && !inFolder(FOLDER + '.md'));
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
