// Vdex Buyers is built only by hand and never published: its workflow (.github/workflows/buyers.yml) runs on "Run
// workflow" alone, builds the Windows installer as the run's Artifact, signs it exactly as the Vdex installers are signed
// (desktop.yml's Azure Artifact Signing switch, secrets and variables) and has no way to publish (no Cloudflare, no R2);
// and nothing in buyers/ is part of the website, the Vdex installers or the offline cache. The guide tells the owner how.
const fs = require('fs');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');

(async () => {
  try {
    const wf = fs.readFileSync(path.join(REPO, '.github/workflows/buyers.yml'), 'utf8'), desk = fs.readFileSync(path.join(REPO, '.github/workflows/desktop.yml'), 'utf8');
    const on = (wf.match(/^on:\n((?:\s+.*\n)+?)\S/m) || [])[1] || '';
    ok('the workflow runs only by hand: no push, tag, schedule or pull request', /^\s+workflow_dispatch:/m.test(on) && !/push|tags|schedule|pull_request|workflow_run|repository_dispatch/.test(on), on);
    ok('…reads the repository only, and has one job that builds on Windows', /^permissions:\n\s+contents: read\n/m.test(wf) && (wf.match(/^\s{2}\w+:\n\s{4}runs-on:/gm) || []).length === 1 && /runs-on: windows-latest/.test(wf));
    ok('…and has no way to publish: no Cloudflare, no R2, no publish job, electron-builder told --publish never', !/CLOUDFLARE|wrangler|r2 object|\bpublish:/i.test(wf.replace(/--publish never/g, '')) && /--publish never/.test(wf));
    ok('the installer is the run\'s Artifact: vdex-buyers-windows, buyers/dist/*.exe', /name: vdex-buyers-windows\n\s+path: buyers\/dist\/\*\.exe\n\s+if-no-files-found: error/.test(wf));
    const uses = s => [...s.matchAll(/uses: (\S+)/g)].map(m => m[1]).sort();
    const deskUses = new Set(uses(desk));
    ok('actions pinned to the same commits as the Vdex installers\' workflow', uses(wf).length === 3 && uses(wf).every(u => /@[0-9a-f]{40}$/.test(u) && deskUses.has(u)), uses(wf).join(' '));
    const azureLine = s => (s.match(/echo "azure=.*"/) || [''])[0];
    ok('signing switches itself on exactly as for the Vdex installers (the Azure secret and account variable)', azureLine(wf) !== '' && azureLine(wf) === azureLine(desk));
    const flags = s => (s.match(/"--config\.win\.azureSignOptions\.[^"]+"/g) || []);
    ok('…with the same four Azure signing settings', flags(wf).length === 4 && JSON.stringify(flags(wf)) === JSON.stringify(flags(desk)), flags(wf).join(' '));
    const envOf = s => ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZ_PUBLISHER', 'AZ_ENDPOINT', 'AZ_ACCOUNT', 'AZ_PROFILE', 'AZURE', 'AZ_SECRET'].map(n => (s.match(new RegExp(`^\\s+${n}: (\\$\\{\\{[^}]+\\}\\})`, 'gm')) || []).join('|'));
    ok('…and the same secrets and variables, under the same names', JSON.stringify(envOf(wf)) === JSON.stringify(envOf(desk)) && envOf(wf).every(Boolean), JSON.stringify(envOf(wf)));
    ok('…so until the owner sets them up the installer comes out unsigned (signing only when azure=true)', /if \[ "\$AZURE" = true \]; then/.test(wf));
    ok('the app\'s copies of the code library and keys are checked before building', /node buyers\/build\.mjs --check/.test(wf) && /--projectDir buyers --win/.test(wf));
    // Never published by anything else.
    const { PAGES, DIRS } = await import(path.join(ROOT, 'tools/site-files.mjs'));
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok('buyers/ is not part of the website, the Vdex installers or the offline cache', ![...PAGES, ...DIRS].some(p => /buyers/.test(p)) && !rootPkg.build.files.some(f => /buyers/.test(f)) && !/buyers\//.test(sw));
    const pages = fs.readFileSync(path.join(REPO, '.github/workflows/pages.yml'), 'utf8');
    ok('…and the website\'s workflow does not mention it', !/buyers/.test(pages) && !/buyers/.test(desk));
    const doc = fs.readFileSync(path.join(ROOT, 'docs/selling-desktop.md'), 'utf8');
    const part = (doc.split(/\n## Part 11\b/)[1] || '').split(/\n## Part \d+/)[0];
    ok('the guide has a part on installing and using Vdex Buyers, in short numbered steps', /Vdex Buyers/.test(doc.match(/\n## Part 11[^\n]*/) || '') && /Build Vdex Buyers/.test(part) && /More info/.test(part) && /Run anyway/.test(part) && (part.match(/^\d+\. /gm) || []).length >= 9);
    ok('…with how to download each export (Stripe payments and subscriptions, Google Play) and import it', /Transactions/.test(part) && /Export/.test(part) && /UTC/.test(part) && /Subscriptions/.test(part) && /Download reports/.test(part) && /Estimated sales/.test(part) && /ledger\.csv/.test(part) && /Match with the shop/.test(part));
    ok('the folder is one outside OneDrive and other sync programs, backed up to a USB drive (Documents is often in OneDrive)', /OneDrive/.test(part) && /USB drive/.test(part) && !/Documents\\Vdex Buyers/.test(part) && /C:\\Users\\/.test(part));
    ok('the monthly import covers the last 3 months, so a refund or dispute on an older payment is caught (Stripe\'s export is by the payment\'s date)', /\*\*Last 3 months\*\*/.test(part) && !/\*\*Last month\*\*/.test(part) && /date the payment was made/.test(part));
    ok('the install step says Windows asks for permission once (it installs for the whole PC)', /Yes/.test(part) && /Program Files/.test(part));
    ok('a deletion: the book and its backup copies, even when the server part cannot be done', /backup copies/.test(part + doc.split(/\n## Part 8\b/)[1]) && /generator page/.test((doc.split(/\n## Part 8\b/)[1] || '').split(/\n## Part \d+/)[0]) && /server part/.test(doc));
    const everyday = (doc.split(/\n## Part 8\b/)[1] || '').split(/\n## Part \d+/)[0];
    ok('Part 8 (every day) says to use Vdex Buyers, with the generator page as the fallback', /Vdex Buyers/.test(everyday) && /Make and email/.test(everyday) && /fallback/.test(everyday));
    ok('the settings table has OWNER_MAILS_PER_DAY', /\| `OWNER_MAILS_PER_DAY` (\(optional\) )?\|/.test(doc));
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  }
})();
