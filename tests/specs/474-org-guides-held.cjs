// Vdex for Organisations, the public guide pages: a page written but not published yet is named in HELD
// (tools/site-files.mjs, beside PAGES). While it is there it is copied nowhere, on no offline list, in no installer,
// named by nothing that is served, and no screen offers it (js/org/guides.js). Publishing one is moving its name to
// PAGES, and this spec says what else has to change with it. The real pages are checked as they stand; a stand-in page
// in a copy of the repository shows that each rule stops what it is for, so all of this runs with nothing held too.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const has = (f, root = ROOT) => fs.existsSync(path.join(root, f)), read = (f, root = ROOT) => fs.readFileSync(path.join(root, f), 'utf8');
const walk = (d, root = ROOT) => (has(d, root) ? fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => (['node_modules', '.git', '.wrangler', 'site'].includes(e.name) ? [] : e.isDirectory() ? walk(d + '/' + e.name, root) : [d + '/' + e.name])) : []);
const load = text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));   // (guides.js imports nothing)
const DOCS = ['org-terms.html', 'org-privacy.html', 'org-subprocessors.html'];   // the organisation's legal documents: drafts with rules of their own (specs 99, 471, 473)
// The page behind each guide the screens may link to.
const PAGE_OF = { sso: 'org-sso-setup.html', scim: 'org-scim-setup.html', saml: 'org-saml-setup.html' };
const SITE = 'https://vdex.crowmade.app/';
const NOINDEX = /<meta name="robots" content="[^"]*noindex/, HELD_NOTE = /<p\b[^>]*\bdata-held\b/;

/* ---- the rules, each a function that returns what is wrong ---- */
const heldPage = html => [!NOINDEX.test(html) && 'no noindex', !HELD_NOTE.test(html) && 'no "Not published yet" paragraph (data-held)'].filter(Boolean);
const publishedPage = html => [NOINDEX.test(html) && 'still noindex', /\bdata-held\b/.test(html) && 'still says it is not published (data-held)'].filter(Boolean);
const idsOf = html => [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
// js/org/guides.js against the two lists: null exactly while the page is not published, else the page and ids in it.
const guideFaults = (GUIDES, PAGES, page) => Object.entries(PAGE_OF).flatMap(([k, f]) => {
  const g = GUIDES[k], out = PAGES.includes(f);
  if (g === undefined) return [`${k}: not in GUIDES`];
  if (g === null) return out ? [`${k}: ${f} is published, and GUIDES has null for it`] : [];
  if (!out) return [`${k}: ${f} is not published, and GUIDES offers it`];
  if (g.page !== f) return [`${k}: the page is ${g.page}, not ${f}`];
  const parts = Array.isArray(g.parts) ? g.parts : [], ids = idsOf(page(f));
  return [...(parts.length ? [] : [`${k}: no parts`]), ...parts.filter((p, i) => parts.indexOf(p) !== i).map(p => `${k}: ${p} twice`), ...parts.filter(p => !ids.includes(p)).map(p => `${k}: ${f} has no #${p}`)];
}).concat(Object.keys(GUIDES).filter(k => !(k in PAGE_OF)).map(k => `${k}: a guide this spec does not know`));
// What names a held page: everything served, the server's code and the shared site. (guides.js may, in a comment.)
const namesIt = (f, PAGES, root = ROOT) => [...PAGES, 'sw.js', 'manifest.webmanifest', 'styles.css', 'package.json', ...walk('js', root), ...walk('cloudflare', root), ...walk('crowmade', root), ...walk('desktop', root)]
  .filter(x => x !== 'js/org/guides.js' && /\.(html|[cm]?js|css|jsonc?|webmanifest)$|_redirects$|_headers$/.test(x) && has(x, root) && read(x, root).includes(f));
const listIn = (text, name) => [...text.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
const count = (list, f) => list.filter(x => x === f).length;

(async () => {
  const { PAGES, HELD } = await import(path.join(ROOT, 'tools/site-files.mjs'));
  const G = await load(read('js/org/guides.js'));
  const guidePages = PAGES.filter(f => /^org-/.test(f) && !DOCS.includes(f));

  /* ================= the pages as they stand ================= */
  const roots = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
  const wrong = roots.filter(f => PAGES.includes(f) === HELD.includes(f)), gone = [...PAGES, ...HELD].filter(f => !has(f));
  ok(`every page at the top of the repository is published or held, never both, and each one named is there (${PAGES.length} published, ${HELD.length} held)`, roots.length > 5 && !wrong.length && !gone.length && new Set(HELD).size === HELD.length, [wrong, gone]);
  const isOrgOf = f => new RegExp((/const isOrg = p => \/(.*)\/\.test\(p\);/.exec(read(f)) || [])[1] || '^$');
  const stampRule = isOrgOf('tools/stamp-build.mjs'), stageRule = isOrgOf('tools/stage-site.mjs');
  ok('every page whose name begins with org- is one of the organisation\'s for the deploy\'s two tools, by one and the same rule, and no other page is', String(stampRule) === String(stageRule) && [...roots, ...HELD, ...Object.values(PAGE_OF), 'org-security.html'].every(f => stampRule.test(f) === /^org-/.test(f)) && !['org.html', 'js/org-x.html', 'js/organise.js', 'org-x.html.js'].some(f => stampRule.test(f)), String(stampRule));
  // The developer guide tells whoever adds a page the same: which pages are the organisation's, and that one not ready goes in HELD.
  const guide = (/^- \*\*Two offline lists\.\*\*.*$/m.exec(read('docs/developers.md')) || [''])[0];
  ok('docs/developers.md says the same: every org-….html page is left out of SHELL (none picked out by name), and a new page goes in PAGES, or in HELD while it is not to be published', /every top-level page named `org-….html`/.test(guide) && !roots.some(f => /^org-/.test(f) && guide.includes(f)) && /a new top-level page goes into `PAGES` in `tools\/site-files\.mjs`, or into `HELD` there while it is not to be published/.test(guide), guide.slice(0, 80) || 'the paragraph is gone');
  const badHeld = HELD.flatMap(f => heldPage(read(f)).map(w => `${f}: ${w}`));
  ok('each held page says it is not published yet and is marked noindex', !badHeld.length, badHeld.join(', '));
  const badOut = guidePages.flatMap(f => publishedPage(read(f)).map(w => `${f}: ${w}`));
  ok('each published guide page has neither mark', !badOut.length, badOut.join(', '));
  const sw = read('sw.js'), offline = [...listIn(sw, 'SHELL'), ...listIn(sw, 'ORG_SHELL')], packed = JSON.parse(read('package.json')).build.files;
  const named = HELD.flatMap(f => [...namesIt(f, PAGES).map(x => `${x} names ${f}`), ...(offline.includes(f) ? [`sw.js lists ${f}`] : []), ...(packed.includes(f) ? [`the desktop app carries ${f}`] : [])]);
  ok('no held page is on an offline list or in the desktop app, and nothing served, on the server or on the shared site names one', !named.length, named.join(', '));

  /* ================= js/org/guides.js ================= */
  const faults = guideFaults(G.GUIDES, PAGES, read);
  ok('js/org/guides.js offers a guide exactly when its page is published, and only parts that page has', !faults.length, faults.join(', '));
  ok('…it imports nothing, and no module outside js/org/ names it', !/\bimport\b\s*[({'"*\w]/.test(read('js/org/guides.js').replace(/\/\/[^\n]*/g, '')) && Object.isFrozen(G.GUIDES) && !walk('js').filter(f => f.endsWith('.js') && !f.startsWith('js/org/')).some(f => /org\/guides\.js/.test(read(f))));
  const shut = Object.keys(PAGE_OF).filter(k => G.GUIDES[k] === null);
  ok('guideUrl gives \'\' (draw no link) for a guide that is not published, whatever part is asked for, and for one that does not exist', shut.every(k => G.guideUrl(k) === '' && G.guideUrl(k, 'okta') === '') && G.guideUrl('nothing') === '' && G.guideUrl() === '');
  const open = Object.keys(PAGE_OF).filter(k => G.GUIDES[k]);
  ok('…and the full address for one that is', open.every(k => G.guideUrl(k) === SITE + PAGE_OF[k] && G.GUIDES[k].parts.every(p => G.guideUrl(k, p) === `${SITE}${PAGE_OF[k]}#${p}`)));
  const FILLED = "Object.freeze({ sso: { page: 'org-sso-setup.html', parts: ['okta', 'locked-out'] }, scim: null, saml: null })";
  const filled = await load(read('js/org/guides.js').replace(/Object\.freeze\(\{[^;]*\}\)(?=;)/, () => FILLED));
  ok('with one filled in: its address, the address of a part it has, and nothing for a part it lacks or for the others', filled.guideUrl('sso') === SITE + 'org-sso-setup.html' && filled.guideUrl('sso', 'okta') === SITE + 'org-sso-setup.html#okta' && filled.guideUrl('sso', 'locked-out') === SITE + 'org-sso-setup.html#locked-out' && filled.guideUrl('sso', 'nowhere') === '' && filled.guideUrl('scim') === '' && filled.guideUrl('saml', 'okta') === '', [filled.guideUrl('sso', 'okta'), filled.guideUrl('sso', 'nowhere')]);
  const none = { sso: null, scim: null, saml: null }, there = () => '<h2 id="okta">Okta</h2><h2 id="locked-out">x</h2>', SSO = 'org-sso-setup.html';
  ok('…and the check above finds a guide offered while its page is held, one left out once it is published, a wrong page and a part the page lacks', guideFaults(none, [], there).length === 0 && guideFaults(filled.GUIDES, [SSO], there).length === 0
    && /not published, and GUIDES offers it/.test(guideFaults(filled.GUIDES, [], there).join()) && /has null for it/.test(guideFaults(none, [SSO], there).join())
    && /not org-sso-setup/.test(guideFaults({ ...none, sso: { page: 'org-scim-setup.html', parts: ['okta'] } }, [SSO], there).join()) && /has no #google/.test(guideFaults({ ...none, sso: { page: SSO, parts: ['google'] } }, [SSO], there).join()));

  /* ================= a stand-in page, and the day a page is published, in a copy ================= */
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-held-'));
  try {
    for (const n of fs.readdirSync(ROOT)) if (/\.(html|css|webmanifest)$/.test(n) || ['js', 'vendor', 'icons', 'tools', '.well-known', 'sw.js'].includes(n)) fs.cpSync(path.join(ROOT, n), path.join(copy, n), { recursive: true });
    const at = f => path.join(copy, f), LIST = 'tools/site-files.mjs', listWas = read(LIST), swWas = read('sw.js');
    const STAND = 'org-stand-in.html', META = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'";
    const standIn = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${META}"><meta name="robots" content="noindex"><title>Stand-in</title></head><body><main><p class="draft" data-held data-f="-">Not published yet.</p><h2 id="okta">Okta</h2></main></body></html>`;
    const setLists = (pages, held) => {
      let t = listWas.replace(/export const HELD = \[[^\]]*\];/, () => `export const HELD = [${held.map(f => `'${f}'`).join(', ')}];`);
      if (pages.length) t = t.replace("export const PAGES = ['index.html',", () => `export const PAGES = ['index.html', ${pages.map(f => `'${f}'`).join(', ')},`);
      if ((pages.length && !t.includes(`['index.html', '${pages[0]}'`)) || !/export const HELD = \[/.test(t)) throw new Error('tools/site-files.mjs no longer has the PAGES and HELD lines this spec changes');
      fs.writeFileSync(at(LIST), t);
    };
    const run = (tool, ...args) => { const r = spawnSync(process.execPath, [at(tool), ...args], { cwd: copy, env: { ...process.env, BUILD_SHA: 'eee5555fff', GITHUB_SHA: '' }, encoding: 'utf8' }); return { status: r.status, said: (r.stdout + r.stderr).trim().slice(0, 300) }; };
    const stage = () => { fs.rmSync(at('out'), { recursive: true, force: true }); return run('tools/stage-site.mjs', 'out', '--cloudflare'); };
    const served = () => walk('out', copy).map(f => f.slice(4));
    const lists = () => { const s = read('sw.js', copy); return { shell: listIn(s, 'SHELL'), org: listIn(s, 'ORG_SHELL') }; };
    const stamp = () => { fs.writeFileSync(at('sw.js'), swWas); return run('tools/stamp-build.mjs'); };

    fs.writeFileSync(at(STAND), standIn);
    setLists([], HELD); let r = stage();
    ok('a page in neither list stops the deploy, which says where to name it', r.status === 1 && /not in tools\/site-files\.mjs/.test(r.said) && /HELD/.test(r.said) && r.said.includes(STAND) && !fs.existsSync(at('out')), r);
    setLists([STAND], [...HELD, STAND]); r = stage();
    ok('a page in both lists stops it', r.status === 1 && r.said.includes('Pages both held and published: ' + STAND) && !fs.existsSync(at('out')), r);
    setLists([], [...HELD, STAND, 'org-nowhere.html']); r = stage();
    ok('a held page that is not there stops it', r.status === 1 && r.said.includes('Held pages that do not exist: org-nowhere.html') && !fs.existsSync(at('out')), r);

    // held: the deploy goes through, and leaves the page out of everything
    const nowHeld = [...HELD, STAND]; setLists([], nowHeld);
    const st = stamp(); r = stage(); let l = lists(), files = served();
    ok('with a held page the deploy goes through', st.status === 0 && r.status === 0 && files.includes('index.html') && files.includes('org-terms.html') && l.org.includes('org-terms.html') && l.org.includes('js/org/guides.js'), [st, r]);
    const headers = () => read('out/_headers', copy), leaks = nowHeld.filter(f => files.some(x => path.posix.basename(x) === f) || headers().includes(f) || l.shell.includes(f) || l.org.includes(f) || namesIt(f, PAGES, copy).length);
    ok('…and the held page is not copied, has no line in _headers and is on neither offline list of the stamped worker', r.status === 0 && !leaks.length, leaks);
    // the guard on names, and a link from a page that is published
    const privacy = read('privacy.html', copy); fs.writeFileSync(at('privacy.html'), privacy.replace('</body>', `<a href="${STAND}">x</a></body>`));
    r = stage(); const seen = namesIt(STAND, PAGES, copy); fs.writeFileSync(at('privacy.html'), privacy);
    ok('a published page that links to a held one stops the deploy, and is found by the check above', privacy.includes('</body>') && r.status === 1 && r.said.includes('privacy.html → ' + STAND) && seen.join() === 'privacy.html', [r, seen]);
    fs.writeFileSync(at('js/org/zz-link.js'), `export const a = '${SITE}${STAND}';\n`); const inJs = namesIt(STAND, PAGES, copy); fs.rmSync(at('js/org/zz-link.js'));
    ok('…and so is a screen that names one', inJs.join() === 'js/org/zz-link.js', inJs);
    ok('the marks are checked both ways: a held page without them, and a published one that kept them', heldPage(standIn).length === 0 && heldPage('<p>x</p>').length === 2 && publishedPage(standIn).length === 2 && publishedPage('<p>x</p>').length === 0);

    // the day they are published: each held page (and the stand-in) moved to PAGES, stamped and staged as a deploy does
    setLists(nowHeld, []);
    const st2 = stamp(); r = stage(); l = lists(); files = served();
    const own = f => { const m = read(f, copy).match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/); return m ? `${m[1].trim().replace(/;$/, '')}; frame-ancestors 'none'` : null; };
    const rules = f => headers().split(/\n(?=\S)/).filter(b => b.split('\n')[0] === '/' + f);
    const bad = r.status === 0 ? nowHeld.filter(f => count(files, f) !== 1 || count(l.org, f) !== 1 || l.shell.includes(f) || rules(f).length !== 1 || !own(f) || !rules(f)[0].includes('Content-Security-Policy: ' + own(f) + '\n')) : nowHeld;
    ok('the day they are published: each is served once, with its own security policy, and is on the list a device in a team keeps offline, once, and never on the one everyone downloads', st2.status === 0 && r.status === 0 && !bad.length, [st2, r, bad]);
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
