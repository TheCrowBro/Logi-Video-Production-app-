// Vdex for Organisations, the built-in region tax table for Team Budget (js/org/tax-regions.js): a dated table that ships
// with the app (never fetched; nothing about a region or an amount leaves the device), covering the US (50 states and DC,
// and the federal scale), the UK (and Scotland, whose income tax differs), the EU 27, Canada (federal, provinces and
// territories) and Australia (federal, states and territories). Each entry has an income tax planning rate that says
// what it means, the sales tax / VAT / GST a client is charged, the date the figures are right for, a source and the
// date it was read. The lookup API: a rate for a region and kind, its date and source, isStale (older than 12 months),
// an admin's override, and the team's buffer (2 percentage points by default) shown on its own line and never added to
// a client's bill. Pure checks in Node: no browser, no server.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => ISO.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

const US = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'].map(s => 'US-' + s);
const EU = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'];
const CA = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'].map(s => 'CA-' + s);
const AU = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'].map(s => 'AU-' + s);
// Where a figure may come from: the governments' own pages, and the one compilation used where no single official
// table exists (Tax Foundation, which cites the European Commission's Taxes in Europe Database and the states' own
// schedules), which an entry must then mark as compiled.
const OFFICIAL = /(^|\.)(gov|gov\.uk|gov\.au|gc\.ca|canada\.ca|europa\.eu|revenuquebec\.ca|emta\.ee|valtioneuvosto\.fi|maine\.gov|utah\.gov|wv\.gov|sc\.gov|georgia\.gov|arkansas\.gov)$/;
const COMPILED = /(^|\.)taxfoundation\.org$/;

(async () => {
  let T;
  try { T = await import(path.join(ROOT, 'js/org/tax-regions.js')); } catch (e) { ok('js/org/tax-regions.js loads', false, String(e && e.message || e)); return; }
  const all = T.list(), codes = all.map(r => r.code);

  /* ------------------------------------------------ coverage ------------------------------------------------ */
  ok('the US: all 50 states and DC, and the federal scale', US.every(c => codes.includes(c)) && US.length === 51 && codes.includes('US'), US.filter(c => !codes.includes(c)));
  ok('the UK, and Scotland on its own (its income tax differs)', codes.includes('GB') && codes.includes('GB-SCT'));
  ok('all 27 EU countries', EU.length === 27 && EU.every(c => codes.includes(c)), EU.filter(c => !codes.includes(c)));
  ok('Canada: federal and every province and territory (13)', codes.includes('CA') && CA.every(c => codes.includes(c)), CA.filter(c => !codes.includes(c)));
  ok('Australia: federal and every state and territory (8)', codes.includes('AU') && AU.every(c => codes.includes(c)), AU.filter(c => !codes.includes(c)));
  ok('nothing else, and no code twice', codes.length === 51 + 1 + 2 + 27 + 14 + 9 && new Set(codes).size === codes.length, codes.length);

  /* ------------------------------------------------ structure ------------------------------------------------ */
  const bad = [];
  for (const r of all) {
    if (typeof r.name !== 'string' || !r.name.trim()) bad.push(r.code + ': no name');
    if (!/^[A-Z]{3}$/.test(r.currency || '')) bad.push(r.code + ': no currency');
    if (r.parent && !codes.includes(r.parent)) bad.push(r.code + ': parent ' + r.parent + ' unknown');
    for (const kind of ['income', 'sales']) {
      const x = r[kind];
      if (!x) { bad.push(r.code + ': no ' + kind); continue; }
      if (typeof x.rate !== 'number' || !(x.rate >= 0 && x.rate < 70)) bad.push(`${r.code} ${kind}: rate ${x.rate}`);
      if (!validDate(x.effective) || !validDate(x.retrieved)) bad.push(`${r.code} ${kind}: dates ${x.effective} ${x.retrieved}`);
      else if (x.effective > x.retrieved && !x.ahead) bad.push(`${r.code} ${kind}: effective after it was read`);
      let host = ''; try { const u = new URL(x.source); host = u.protocol === 'https:' ? u.hostname : ''; } catch { /* not a URL */ }
      if (!host) bad.push(`${r.code} ${kind}: source ${x.source}`);
      else if (x.sourceKind === 'official' ? !OFFICIAL.test(host) : x.sourceKind === 'compiled' ? !COMPILED.test(host) : true) bad.push(`${r.code} ${kind}: ${x.sourceKind} source at ${host}`);
    }
    const i = r.income || {};
    if (!T.BASIS[i.basis]) bad.push(r.code + ': basis ' + i.basis);
    if (typeof i.means !== 'string' || i.means.length < 20) bad.push(r.code + ': income rate without what it means');
    if (i.basis === 'ref' && !(i.at && i.at.amount > 0 && i.at.currency === r.currency)) bad.push(r.code + ': reference income missing');
    if (i.basis === 'none' && i.rate !== 0) bad.push(r.code + ': no income tax but a rate');
    if (i.bands) {
      const b = i.bands, up = b.every((x, k) => Array.isArray(x) && x.length === 2 && (k === 0 ? x[0] === 0 : x[0] > b[k - 1][0]));
      if (!up) bad.push(r.code + ': bands not rising from 0');
      if (i.basis === 'ref' && T.bandRate(r.code, i.at.amount) !== i.rate) bad.push(r.code + ': planning rate ' + i.rate + ' is not the band at ' + i.at.amount);
      if (i.top !== b[b.length - 1][1]) bad.push(r.code + ': top is not the last band');
    }
    if (typeof i.top === 'number' && i.top < i.rate) bad.push(r.code + ': top below the planning rate');
    if (!['VAT', 'GST', 'HST', 'GST+PST', 'GST+QST', 'sales', 'none'].includes(r.sales && r.sales.kind)) bad.push(r.code + ': sales kind ' + (r.sales && r.sales.kind));
    if (r.sales && r.sales.parts && Math.abs(Object.values(r.sales.parts).reduce((a, b) => a + b, 0) - r.sales.rate) > 1e-9) bad.push(r.code + ': sales parts do not add up');
  }
  ok('every entry: a name, a currency, both kinds with a rate, the date it is right for, a source and the date it was read', bad.length === 0, bad.join(' | '));
  const kinds = new Set(all.flatMap(r => [r.income.sourceKind, r.sales.sourceKind]));
  ok('…each source marked official or compiled (and a compiled one is only the named compilation)', [...kinds].every(k => k === 'official' || k === 'compiled'), [...kinds]);
  const dated = all.flatMap(r => [r.income.retrieved, r.sales.retrieved]);
  ok('…read no earlier than 2026 and none after the table\'s own date', dated.every(d => d >= '2026-01-01' && d <= T.CHECKED) && validDate(T.CHECKED), T.CHECKED);
  ok('…and every income rate in force for 2026 (or the tax year that began in 2026)', all.every(r => r.income.effective >= '2026-01-01'), all.filter(r => r.income.effective < '2026-01-01').map(r => r.code));

  /* --------------------------------------------- what the figures say --------------------------------------------- */
  const inc = c => T.rate(c, 'income'), sal = c => T.rate(c, 'sales');
  ok('US: no state income tax in AK, FL, NV, NH, SD, TN, TX, WA, WY', ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WA', 'WY'].every(s => inc('US-' + s) === 0 && T.region('US-' + s).income.basis === 'none'));
  ok('US: no state sales tax in AK, DE, MT, NH, OR; California 7.25%, Texas 6.25%, New York 4%', ['AK', 'DE', 'MT', 'NH', 'OR'].every(s => sal('US-' + s) === 0) && sal('US-CA') === 7.25 && sal('US-TX') === 6.25 && sal('US-NY') === 4);
  ok('US 2026 changes made after January are in: Georgia 4.99%, Utah 4.45%, Arkansas 3.7%, West Virginia 4.58%, South Carolina 5.21%, Maine\'s top 9.15%', inc('US-GA') === 4.99 && inc('US-UT') === 4.45 && inc('US-AR') === 3.7 && inc('US-WV') === 4.58 && inc('US-SC') === 5.21 && T.region('US-ME').income.top === 9.15);
  ok('US: the planning rate is the band at $100,000 (California 9.3%, top 13.3%); federal 22% at that income', inc('US-CA') === 9.3 && T.region('US-CA').income.top === 13.3 && inc('US') === 22 && T.region('US-CA').income.at.amount === 100000);
  ok('UK: 20% basic rate (higher 40%, additional 45%), VAT 20%', inc('GB') === 20 && T.bandRate('GB', 60000) === 40 && T.region('GB').income.top === 45 && sal('GB') === 20 && T.region('GB').sales.kind === 'VAT');
  ok('Scotland: its own bands (19, 20, 21, 42, 45, 48%), and UK VAT', JSON.stringify(T.region('GB-SCT').income.bands.map(b => b[1])) === '[0,19,20,21,42,45,48]' && sal('GB-SCT') === 20);
  ok('EU VAT: Germany 19%, France 20%, Hungary 27%, Luxembourg 17%, Finland 25.5%, Estonia 24%, Romania 21%', sal('DE') === 19 && sal('FR') === 20 && sal('HU') === 27 && sal('LU') === 17 && sal('FI') === 25.5 && sal('EE') === 24 && sal('RO') === 21);
  ok('Ireland: a self-employed person\'s top rate is 51% (40% + USC 8% + the 3% USC surcharge on self-employed income above EUR 100,000)', inc('IE') === 51 && T.region('IE').income.top === 51 && /3% /.test(T.region('IE').note) && /self-employed/.test(T.region('IE').note) && /100,000/.test(T.region('IE').note), [inc('IE'), T.region('IE').note]);
  ok('Canada: federal 20.5% at C$100,000, Ontario HST 13%, Nova Scotia 14%, Quebec GST + QST 14.975%, Alberta GST 5%', inc('CA') === 20.5 && sal('CA-ON') === 13 && sal('CA-NS') === 14 && sal('CA-QC') === 14.975 && sal('CA-AB') === 5 && T.region('CA-QC').sales.kind === 'GST+QST');
  ok('Australia: federal 30% at A$100,000 (2026-27), GST 10% everywhere, no state income tax', inc('AU') === 30 && AU.every(c => sal(c) === 10 && inc(c) === 0 && T.region(c).parent === 'AU'));

  /* -------------------------------------------------- the API -------------------------------------------------- */
  ok('a rate for a region and kind, whatever the case of its code; an unknown region or kind has none', T.rate('us-ca', 'sales') === 7.25 && T.rate('XX', 'income') === null && T.rate('GB', 'payroll') === null);
  ok('its date and source', T.date('GB', 'income') === T.region('GB').income.effective && /^https:\/\/www\.gov\.uk\//.test(T.source('GB', 'income')) && T.date('XX', 'income') === null);
  ok('with the federal (parent) rate on top where both apply: Ontario 9.15 + 20.5; Quebec\'s federal share less its 16.5% abatement', T.rate('CA-ON', 'income', { withParent: true }) === 29.65 && T.rate('CA-QC', 'income', { withParent: true }) === Math.round((19 + 20.5 * 0.835) * 1e4) / 1e4 && T.rate('US-OR', 'income', { withParent: true }) === 30.75 && T.rate('GB', 'income', { withParent: true }) === 20);
  ok('…but never for sales tax: a province\'s rate is already what a client is charged there', T.rate('CA-ON', 'sales', { withParent: true }) === 13 && T.rate('AU-NSW', 'sales', { withParent: true }) === 10);
  ok('isStale: a figure is old once it is more than 12 months past the date it is right for', T.isStale('US-CA', 'income', '2026-12-13') === false && T.isStale('US-CA', 'income', '2027-01-02') === true && T.isStale('GB', 'income', '2027-04-06') === false && T.isStale('GB', 'income', '2027-04-07') === true && T.isStale('US-CA', 'income', '2026-06-01', 3) === true);
  ok('…the same from a date, a Date or a time; an unknown region is not stale', T.isStale('US-CA', 'income', new Date('2027-01-02T12:00:00Z')) === true && T.isStale('US-CA', 'income', Date.parse('2026-12-31T00:00:00Z')) === false && T.isStale('XX', 'income', '2030-01-01') === false);
  const staleOnShip = all.flatMap(r => ['income', 'sales'].filter(k => T.isStale(r.code, k, T.CHECKED)).map(k => r.code + ' ' + k));
  ok('…and no figure is stale on the day the table was checked (every region, both kinds)', staleOnShip.length === 0, staleOnShip.join(' | '));
  ok('…an unchanged VAT, GST or HST is dated the day it was checked, as everywhere else: Canada\'s GST and every province\'s sales figure', [T.region('CA'), ...CA.map(c => T.region(c))].every(r => r.sales.effective === T.CHECKED), [T.region('CA'), ...CA.map(c => T.region(c))].filter(r => r.sales.effective !== T.CHECKED).map(r => r.code + ' ' + r.sales.effective));
  const b = T.withBuffer(5.3);
  ok('the buffer: 2 percentage points by default, on its own line (5.3% + 2% = 7.3%)', b.rate === 5.3 && b.buffer === 2 && b.total === 7.3 && T.BUFFER_DEFAULT === 2);
  ok('…an admin\'s own buffer (0 to 20 points); anything else falls back to 2', T.withBuffer(5.3, 3.5).total === 8.8 && T.withBuffer(5.3, 0).total === 5.3 && T.withBuffer(5.3, -1).buffer === 2 && T.withBuffer(5.3, 'x').buffer === 2 && T.withBuffer(5.3, 50).buffer === 2);
  const sa = T.setAside('US-NY');
  ok('setAside: the region\'s income planning rate, the buffer and the total, each with its date and source', sa.rate === 5.9 && sa.buffer === 2 && sa.total === 7.9 && sa.effective === T.date('US-NY', 'income') && sa.source === T.source('US-NY', 'income') && sa.basis === 'ref' && T.setAside('XX') === null);
  const ch = T.charge('GB');
  ok('charge: what a client is charged is the real rate, never with the buffer', ch.rate === 20 && ch.kind === 'VAT' && !('buffer' in ch) && !('total' in ch) && T.charge('US-OR').rate === 0);
  const ov = { 'US-NY': { income: { rate: 6.5, effective: '2026-11-01', note: 'Our accountant' } }, GB: { sales: { rate: 0 } } };
  ok('an admin\'s override of a region wins, marked as the team\'s, with its own date', T.rate('US-NY', 'income', { overrides: ov }) === 6.5 && T.info('US-NY', 'income', { overrides: ov }).overridden === true && T.info('US-NY', 'income', { overrides: ov }).sourceKind === 'team' && T.setAside('US-NY', { overrides: ov }).total === 8.5 && T.rate('GB', 'sales', { overrides: ov }) === 0 && T.rate('US-NY', 'income') === 5.9);
  ok('…an override without a usable rate is ignored; one without a date is never stale and never newer than the table', T.rate('US-NY', 'income', { overrides: { 'US-NY': { income: { rate: 'lots' } } } }) === 5.9 && T.isStale('US-NY', 'income', '2030-01-01', 12, { overrides: { 'US-NY': { income: { rate: 6 } } } }) === false);
  ok('bandRate: the band an amount falls in (inclusive of its upper bound), null for a region without bands', T.bandRate('GB', 50270) === 20 && T.bandRate('GB', 50271) === 40 && T.bandRate('US-TX', 1) === null && T.bandRate('GB', -5) === 0);
  const r1 = T.region('GB'); try { r1.income.rate = 99; } catch { /* frozen */ } try { r1.sales.parts = {}; } catch { /* frozen */ }
  ok('what a caller gets cannot change the table', T.rate('GB', 'income') === 20 && Object.isFrozen(T.list()[0]) && Object.isFrozen(T.region('GB').income));

  /* -------------------------------------------- how it ships -------------------------------------------- */
  const src = read('js/org/tax-regions.js'), code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  ok('it says the rates are planning estimates, not tax advice', /planning estimates?, not tax advice/i.test(src));
  ok('it is data and pure code: no import, no network, no storage, no DOM', !/(^|[\s;])import[\s{*'"]|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|indexedDB|\bdocument\b|\bwindow\b/.test(code));
  const statics = [];
  const walk = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const f = d + '/' + e.name; if (e.isDirectory()) walk(f); else if (/\.m?js$/.test(e.name) && f !== 'js/org/tax-regions.js' && /(^|[\s;])(import|export)\s[^;()]*?['"][^'"]*tax-regions\.js['"]/.test(read(f))) statics.push(f); } };
  walk('js');
  // Team Budget's sums and section (js/org/tbudget.js, tbudget-ui.js, §15.17) import it statically: they are themselves
  // reached only by import(), which is checked here too (only the section imports the sums statically).
  const TB = ['js/org/tbudget.js', 'js/org/tbudget-ui.js'], tbStatics = [];
  const walkTb = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const f = d + '/' + e.name; if (e.isDirectory()) walkTb(f); else if (/\.m?js$/.test(e.name) && f !== 'js/org/tbudget-ui.js' && /(^|[\s;])(import|export)\s[^;()]*?['"][^'"]*tbudget(-ui)?\.js['"]/.test(read(f))) tbStatics.push(f); } };
  walkTb('js');
  const lazy = statics.filter(f => !TB.includes(f)).concat(tbStatics);
  ok('it is loaded lazily: no module imports it statically but Team Budget\'s, which no module imports statically, index.html never names it, and it is not in the start-up cache', lazy.length === 0 && !/tax-regions/.test(read('index.html')) && !/SHELL = \[[^\]]*(tax-regions|tbudget)/.test(read('sw.js')), lazy);
})().catch(e => { ok('the spec ran', false, String(e && e.stack || e)); });
