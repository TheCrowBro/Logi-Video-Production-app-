// Vdex for Organisations, the sub-processor list (B6, Part F; docs/organisations-design.md §21.2): org-subprocessors.html
// names exactly the services in cloudflare/org/subprocessors.mjs, and that list names every outside service the team
// server and the team's modules call, each with the file and the call behind it. The terms' annex and the privacy notice
// link to the page; it is published like the other organisation documents (a draft, noindex, kept offline only by a
// device in a team) and linked from nowhere outside Vdex for Organisations. Reads files only: no browser, no server.
const fs = require('fs'), path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PAGE = 'org-subprocessors.html';

(async () => {
  const { SUBPROCESSORS } = await import(path.join(ROOT, 'cloudflare/org/subprocessors.mjs'));
  const html = read(PAGE);
  const rows = [...html.matchAll(/<tr data-p="subs-([\w-]+)">([\s\S]*?)<\/tr>/g)].map(m => ({ id: m[1], text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }));
  const ids = SUBPROCESSORS.map(s => s.id);
  ok('the list in code has each service once, with a name', ids.length >= 5 && new Set(ids).size === ids.length && SUBPROCESSORS.every(s => s.name && Object.isFrozen(s)) && Object.isFrozen(SUBPROCESSORS), ids.join(', '));
  ok('the page has one row for each service in the code\'s list, and no other', JSON.stringify(rows.map(r => r.id).sort()) === JSON.stringify([...ids].sort()), rows.map(r => r.id).join(', '));
  ok('each row names its service, and gives what it processes, where and the purpose', SUBPROCESSORS.every(s => { const r = rows.find(x => x.id === s.id); return r && r.text.includes(s.name) && (html.match(new RegExp(`<tr data-p="subs-${s.id}">([\\s\\S]*?)</tr>`))[1].match(/<td data-h="/g) || []).length === 4; }), rows.map(r => r.text.slice(0, 40)).join(' | '));
  ok('the table\'s columns are what it processes, where, and the purpose', /<th>Sub-processor<\/th><th>What it processes<\/th><th>Where<\/th><th>Purpose<\/th>/.test(html));
  // A service in use has the file that calls it and the call itself in that file; one drafted ahead says on the page
  // that it is not in use yet, and names no file, or one that holds its call.
  const inUse = SUBPROCESSORS.filter(s => !s.upcoming), ahead = SUBPROCESSORS.filter(s => s.upcoming);
  ok('every service in use is called where the list says', inUse.length >= 4 && inUse.every(s => s.file && s.calls && read(s.file).includes(s.calls)), inUse.filter(s => !s.file || !read(s.file).includes(s.calls)).map(s => s.id).join(', '));
  ok('a service drafted ahead (company sign-in) names no file or one that holds its call, and its row says it is not in use yet', ahead.length > 0 && ahead.every(s => (s.file ? !!s.calls && read(s.file).includes(s.calls) : !s.calls) && /Not in use yet/.test(rows.find(r => r.id === s.id).text)), ahead.map(s => s.id).join(', '));
  ok('Google sign-in and Auth0 by Okta are on the list, each only for the teams that use them', /Google Workspace as their company sign-in/.test(rows.find(r => r.id === 'google-signin').text) && /SAML company sign-in/.test(rows.find(r => r.id === 'auth0').text) && /links their Drive/.test(rows.find(r => r.id === 'google-drive').text));
  // Every outside address the team server and the team's modules call (string literals, comments left out) belongs to a
  // service on the list, or to Cloudflare, which runs the server; tax-regions.js only shows people where the rates come from.
  const hosts = [];
  for (const dir of ['cloudflare/org', 'js/org']) for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    if (!/\.m?js$/.test(f) || f === 'tax-regions.js' || f === 'subprocessors.mjs') continue;
    const code = read(dir + '/' + f).split('\n').map(l => l.replace(/(^|\s)\/\/\s.*$/, '')).join('\n');
    for (const m of code.matchAll(/['"`]https:\/\/([a-z0-9.-]+)/g)) hosts.push([dir + '/' + f, m[1]]);
  }
  const ours = h => h === 'vdex.crowmade.app' || h === 'object' || /(^|\.)cloudflare\.com$/.test(h) || h === 'cloudflare-dns.com'; // (the last: Cloudflare's own DNS resolver, for the proof of a company's domain, B6 B1)
  const covered = h => SUBPROCESSORS.some(s => s.calls && s.calls.includes('https://' + h));
  // Company sign-in (cloudflare/org/oidc.mjs) names the hosts of two providers. Microsoft's belong to the customer's own
  // directory, which is never our sub-processor. Google's are the google-signin entry's, which names the module and is in use.
  const OIDC = 'cloudflare/org/oidc.mjs', google = SUBPROCESSORS.find(s => s.id === 'google-signin');
  const signIn = (f, h) => f === OIDC && ['login.microsoftonline.com', 'sts.windows.net', 'accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com'].includes(h);
  ok('Google sign-in is in use, called by the company sign-in module and nothing else, and neither page says it is not in use', !google.upcoming && google.file === OIDC && !/Not in use yet/.test(rows.find(r => r.id === 'google-signin').text) && !/not in use yet/i.test(/data-p="o-google-signin"[^\n]*/.exec(read('org-privacy.html'))[0]) && !hosts.some(([f, h]) => f !== OIDC && h === 'accounts.google.com'));
  const stray = hosts.filter(([f, h]) => !ours(h) && !covered(h) && !signIn(f, h));
  ok('every outside service the code calls is on the list', hosts.length > 0 && stray.length === 0, stray.map(x => x.join(': ')).join(', '));
  ok('the page says the customer\'s own identity provider is not our sub-processor, and Frame.io is not one', /identity provider[^<]*is the customer's own choice and the customer's own service, not our sub-processor/.test(html) && /Frame\.io is not a sub-processor/.test(html));
  ok('…and gives 30 days\' notice of a change, with the customer\'s right to object, as the annex does', /at least 30 days before adding or replacing a sub-processor/.test(html) && /If the customer objects/.test(html) && /at least 30 days/.test(read('org-terms.html')));
  // Linked from the terms' annex and the privacy notice; the annex names Auth0.
  const terms = read('org-terms.html'), priv = read('org-privacy.html');
  ok('the terms\' annex links to the list and names Auth0 by Okta', /data-p="dpa-subs-list"[^>]*>[^<]*Auth0 by Okta[\s\S]*?<a href="org-subprocessors\.html">/.test(terms));
  ok('the privacy notice links to it, and has rows for Google sign-in and Auth0', /<a href="org-subprocessors\.html">/.test(priv) && /data-p="o-google-signin"/.test(priv) && /data-p="o-auth0"/.test(priv));
  ok('the page is a draft, noindex, with a security policy of its own, and links nowhere outside the documents', /Draft: not in force\./.test(html) && /<meta name="robots" content="noindex">/.test(html) && /<meta http-equiv="Content-Security-Policy" content="default-src 'none';/.test(html) && [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).every(h => /^(org-terms\.html|org-privacy\.html|icons\/icon\.svg)(#[\w-]+)?$|^\.\/$|^mailto:support@crowmade\.app$/.test(h)));
  // Published like the other organisation documents.
  const pages = read('tools/site-files.mjs').match(/export const PAGES = \[([^\]]*)\]/)[1];
  const isOrgOf = f => new RegExp((/const isOrg = p => \/(.*)\/\.test\(p\);/.exec(read(f)) || [])[1] || '^$');
  ok('it is on the site\'s pages, in the desktop app, and sorted with the organisation\'s files (stamp-build and stage-site)', pages.includes(`'${PAGE}'`) && JSON.parse(read('package.json')).build.files.includes(PAGE) && isOrgOf('tools/stamp-build.mjs').test(PAGE) && isOrgOf('tools/stage-site.mjs').test(PAGE) && !isOrgOf('tools/stamp-build.mjs').test('privacy.html'));
  const sw = read('sw.js'), shell = (sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
  ok('…and never on the list every device keeps offline', !shell.includes(PAGE));
  const outside = ['index.html', 'privacy.html', 'terms.html', 'download.html', 'js/app.js', 'js/pages/settings.js'].filter(f => fs.existsSync(path.join(ROOT, f)) && read(f).includes(PAGE));
  ok('nothing outside Vdex for Organisations links to it', outside.length === 0, outside.join(', '));
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
