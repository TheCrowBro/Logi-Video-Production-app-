// Vdex for Organisations, the terms and privacy drafts for Enterprise (B6, Part F; docs/organisations-design.md §12.11,
// §21.2): every new paragraph says which promises it makes (data-p) and each promise is in spec 80's map, with code
// behind it or on its list of undertakings done by hand; the Enterprise price the terms give is the code's; and the
// terms' version and the documents' date lines are what they were before B6 (they move together, before the first
// Enterprise customer, and not in this build). Reads files only: no browser, no server.
const fs = require('fs'), path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

(async () => {
  // Read in light and in dark: every document's words, its quiet lines and its links against the page and its cards (4.5:1).
  const lum = c => { const v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const pages = ['terms.html', 'privacy.html', 'delete-account.html', ...fs.readdirSync(ROOT).filter(f => /^org-.*\.html$/.test(f))], pale = [];
  for (const f of pages) for (const [, vars] of read(f).split('@media print')[0].matchAll(/:root \{ (--bg: #[0-9a-f]{6};[^}]*)\}/g)) {
    const v = n => (vars.match(new RegExp('--' + n + ': (#[0-9a-f]{6})')) || [])[1];
    for (const fg of ['text', 'muted', 'accent']) for (const bg of ['bg', 'card']) if (!(ratio(v(fg), v(bg)) >= 4.5)) pale.push(`${f}: ${fg} ${v(fg)} on ${bg} ${v(bg)} is ${ratio(v(fg), v(bg)).toFixed(2)}:1`);
  }
  ok('the words, quiet lines and links of every document stand out enough, in light and in dark (4.5:1 or more)', pages.length >= 9 && pale.length === 0, pale.join('; '));
  // The owner's table of settings names every one the server reads.
  const src = fs.readdirSync(path.join(ROOT, 'cloudflare/org')).filter(f => f.endsWith('.mjs')).map(f => read('cloudflare/org/' + f)).join('\n').replace(/^\s*\/\/.*$/gm, '');
  const reads = [...new Set([...src.matchAll(/\bORG_[A-Z0-9_]*[A-Z0-9]\b/g)].map(m => m[0]))].filter(n => !/^ORG_TERMS_/.test(n) && n !== 'ORG_FILES');   // (the terms' version is in proto.js, and ORG_FILES is a bucket)
  const table = read('docs/organisations.md').split('\n').filter(l => /^\| `ORG/.test(l)).map(l => l.split('|')[1]).join(' '), unsaid = reads.filter(n => !table.includes('`' + n + '`'));
  ok('every ORG_ setting the server reads has its row in the owner\'s table (docs/organisations.md)', reads.includes('ORG_ENT_URL') && reads.length > 20 && unsaid.length === 0, unsaid.join(', '));
  const { ENTERPRISE, ORG_TERMS_VERSION } = await import(path.join(ROOT, 'js/org/proto.js'));
  const terms = read('org-terms.html'), priv = read('org-privacy.html'), subs = read('org-subprocessors.html');
  const spec80 = fs.readFileSync(path.join(__dirname, '80-privacy-android.cjs'), 'utf8');
  const map = spec80.slice(spec80.indexOf('const MAP = {'), spec80.indexOf('const HAND = {')), hand = spec80.slice(spec80.indexOf('const HAND = {'), spec80.indexOf('const docs = {}'));
  const inMap = id => new RegExp(`(^|[\\s{,])'?${id.replace(/-/g, '\\-')}'?: \\{ sec: '§`, 'm').test(map);
  const noCode = id => new RegExp(`(^|[\\s{,])'?${id.replace(/-/g, '\\-')}'?: \\{ sec: '[^']*', code: \\[\\]`, 'm').test(map);
  const inHand = id => new RegExp(`(^|[\\s{,])'?${id.replace(/-/g, '\\-')}'?: '`, 'm').test(hand);
  // The paragraphs B6 adds.
  const NEW = { 'org-terms.html': ['ent-price', 'ent-ends', 'ent-admins', 'ent-sso', 'ent-scim', 'dpa-subs-list'], 'org-privacy.html': ['o-google-signin', 'o-auth0', 'subs-page', 'sso-held'], 'org-subprocessors.html': ['subs-cloudflare', 'subs-resend', 'subs-stripe', 'subs-google-drive', 'subs-google-signin', 'subs-auth0', 'subs-frameio', 'dpa-subs-change', 'contact'] };
  const DOCS = { 'org-terms.html': terms, 'org-privacy.html': priv, 'org-subprocessors.html': subs };
  const missing = Object.entries(NEW).flatMap(([f, ids]) => ids.filter(id => !new RegExp(`data-p="([^"]* )?${id}( [^"]*)?"`).test(DOCS[f])).map(id => `${f}: ${id}`));
  ok('each new paragraph of the terms, the privacy notice and the sub-processor list carries its promise (data-p)', missing.length === 0, missing.join(', '));
  // Every paragraph, list item and table row of the body (outside the table heads) is marked, in all three documents.
  const bare = Object.entries(DOCS).flatMap(([f, h]) => { const main = h.slice(h.indexOf('<main>'), h.indexOf('</main>')).replace(/<thead>[\s\S]*?<\/thead>/g, '').replace(/<section class="summary">\s*<h2>[^<]*<\/h2>\s*<ul>/g, '<ul>');
    return [...main.matchAll(/<(p|li|tr)\b([^>]*)>/g)].filter(m => !/\bdata-p="/.test(m[2])).map(m => `${f}: <${m[1]}${m[2]}>`); });
  ok('…and so is every other paragraph, list item and table row of the three documents', bare.length === 0, bare.slice(0, 5).join(', '));
  const all = [...new Set(Object.values(NEW).flat())];
  const unmapped = all.filter(id => !inMap(id)), unhanded = all.filter(id => noCode(id) && !inHand(id));
  ok('each new promise is in spec 80\'s map, with code behind it or on its list of undertakings done by hand', !unmapped.length && !unhanded.length, `not in the map: ${unmapped.join(', ')}; no code, not by hand: ${unhanded.join(', ')}`);
  ok('the promises with no code behind them are the undertakings done by hand, and no others', all.filter(noCode).sort().join(',') === ['contact'].join(','), all.filter(noCode).join(', '));
  // The price.
  const li = id => text((new RegExp(`<li data-p="${id}">([\\s\\S]*?)</li>`).exec(terms) || [])[1] || '');
  const price = /is ([\d,]+) US dollars a (month|year), billed (monthly|yearly), on top of the team plan/.exec(li('ent-price'));
  ok(`the terms give Enterprise's price as the code does: ${ENTERPRISE.price} US dollars a ${ENTERPRISE.every}, billed monthly, on top of the team plan, renewing each month`, !!price && Number(price[1].replace(/,/g, '')) === ENTERPRISE.price && price[2] === ENTERPRISE.every && price[3] === 'monthly' && /renews each month until it is cancelled/.test(li('ent-price')), li('ent-price'));
  ok(`…and its admins as the code does (${ENTERPRISE.admins}), each after the primary admin taking a seat`, new RegExp(`up to ${ENTERPRISE.admins} admins`).test(li('ent-admins')) && /Each admin after the first takes a seat/.test(li('ent-admins')) && /primary admin/.test(li('ent-admins')));
  ok('the yearly subscriptions\' sentence no longer says "Both", now that there are three kinds', !/Both renew each year/.test(terms) && /Each of these renews every year until it is cancelled/.test(li('price-year')));
  ok('the customer answers for its identity provider, and a removal takes effect when the provider tells us', /The customer is responsible for its identity provider/.test(terms) && /takes effect when the provider tells us/.test(li('ent-scim')) && /Admins are never locked out this way/.test(li('ent-scim')));
  ok('the terms\' Enterprise section is numbered after the last one, so no section number in the documents moved', /<h2 id="law">16\. Law, notices and contact<\/h2>[\s\S]*<h2 id="enterprise">17\. Enterprise: company sign-in and provisioning<\/h2>[\s\S]*<h2 id="dpa">Annex/.test(terms) && /section 17/.test(li('ent-price')));
  ok('the privacy notice says what the server keeps for company sign-in: proven domains, scrambled identity links, provisioned names sealed, the last sign-in', /domains the team has proven/.test(priv) && /only as scrambled values/.test(priv) && /sealed with a key of the server's/.test(priv) && /time of each person's last sign-in/.test(priv));
  // Unchanged in B6: the version people agree to, and the date lines. Before the first Enterprise customer they move
  // together (and the 30 days' notice of the new sub-processors starts); this spec is changed then, with them.
  ok('ORG_TERMS_VERSION is unchanged (draft-2026-12-02)', ORG_TERMS_VERSION === 'draft-2026-12-02', ORG_TERMS_VERSION);
  const dateLine = h => ((/<p class="meta"[^>]*>(Draft of [^.]+)\./.exec(h)) || [])[1];
  ok('the terms\' and the privacy notice\'s date lines are unchanged (Draft of 4 December 2026)', dateLine(terms) === 'Draft of 4 December 2026' && dateLine(priv) === 'Draft of 4 December 2026', `${dateLine(terms)} / ${dateLine(priv)}`);
  // The screens and Team Budget give the same price from the same constant.
  ok('the Enterprise card and Team Budget take the price from ENTERPRISE, not a number of their own', /ENTERPRISE\.price/.test(read('js/org/billing.js')) && /amount: ENTERPRISE\.price, every: ENTERPRISE\.every/.test(read('js/org/tbudget.js')) && !/\b200 USD\b/.test(read('js/org/billing.js')));
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
