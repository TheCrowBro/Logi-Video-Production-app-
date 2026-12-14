// Vdex for Organisations: the built-in region tax table for Team Budget. A dated table that ships with the app: it is
// never fetched, and nothing about a region or an amount leaves the device. Loaded with import() only, when Team Budget
// needs a region's rate; never at start-up.
//
// These are planning estimates, not tax advice. They help a team set money aside and fill in a quote's tax line; what a
// person or a business actually owes depends on their own circumstances, and an admin can override any region.
//
// Each region has two kinds of rate, in percent:
//   income: a single income tax PLANNING rate for a self-employed person, and what it means (`basis`, `means`):
//     'ref'  - the statutory rate of the band that a stated reference taxable income falls in (`at`), the rate on the
//              last unit of that income: US$100,000, C$100,000, A$100,000, £40,000. It leaves out deductions, credits,
//              surtaxes and local taxes, and social contributions (US self-employment tax, UK National Insurance,
//              Australia's Medicare levy, Canada's CPP). `top` is the highest statutory rate; `bands`, where given, are
//              [from, rate] with each band applying to income above `from`.
//     'top'  - the top statutory rate (EU: central and local rates and surtaxes combined, social contributions left out).
//              Most people pay less: an admin will usually want to override it.
//     'none' - no income tax at this level (a state without one; an Australian state, where income tax is federal).
//     A region with a `parent` (a US state, a Canadian province or territory, an Australian state or territory) adds the
//     parent's federal rate on top when asked (`withParent`); Quebec residents' federal tax is cut by the 16.5% Quebec
//     abatement, so only 0.835 of the federal rate is added there (`parentShare`).
//   sales: what a client is charged there: VAT, GST, HST, GST + PST/QST, or the US state's base sales tax (local sales
//     taxes are left out). A province's or state's rate is already the whole rate charged there.
// Each kind has `effective` (the date the figure is right for: the start of the tax year it is for, or the date an
// official table showed it in force; a VAT, GST, HST or provincial sales rate that has not changed is dated the day this
// table was checked against its official page, CHECKED), `source` (where it was read), `sourceKind` ('official': a government's own page;
// 'compiled': a named compilation of the governments' figures, used where no single official table was readable) and
// `retrieved` (the date it was read). isStale() flags a figure more than 12 months past its `effective` date.
//
// The team's buffer: BUFFER_DEFAULT percentage points on top of the income planning rate, shown on its own line
// (5.3% + 2% = 7.3%). It is the team's own set-aside and is never added to what a client is charged.

export const CHECKED = '2026-12-13';     // the date this table was last checked against its sources
export const BUFFER_DEFAULT = 2;
export const BASIS = {
  ref: 'the rate of the band a reference taxable income falls in',
  top: 'the top statutory rate',
  none: 'no income tax here',
};

const R = CHECKED;
const S = {
  usTF: 'https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/',
  usSalesTF: 'https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/',
  irs: 'https://www.irs.gov/newsroom/irs-releases-tax-inflation-adjustments-for-tax-year-2026-including-amendments-from-the-one-big-beautiful-bill',
  ga: 'https://dor.georgia.gov/taxes/important-tax-updates',
  ut: 'https://le.utah.gov/Session/2026/bills/enrolled/SB0060.pdf',
  wv: 'https://tax.wv.gov/Individuals/Pages/PersonalIncomeTaxReductionBill.aspx',
  sc: 'https://dor.sc.gov/news/information-about-h-4216',
  me: 'https://www.maine.gov/revenue/sites/maine.gov.revenue/files/2026-05/ind_tax_rate_sched_2026_rev.pdf',
  ar: 'https://taxfoundation.org/blog/arkansas-income-tax-cut-rates/',
  ukIncome: 'https://www.gov.uk/income-tax-rates',
  ukScot: 'https://www.gov.uk/scottish-income-tax',
  ukVat: 'https://www.gov.uk/vat-rates',
  euVat: 'https://europa.eu/youreurope/business/taxation/vat/vat-rules-rates/index_en.htm',
  euTop: 'https://taxfoundation.org/data/all/eu/top-personal-income-tax-rates-europe/',
  ee: 'https://www.emta.ee/en/node/488',
  caIncome: 'https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/current-year.html',
  qc: 'https://www.revenuquebec.ca/en/businesses/source-deductions-and-employer-contributions/employers-principal-changes-for-2026/',
  caSales: 'https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate/calculator.html',
  auRates: 'https://treasury.gov.au/sites/default/files/2024-02/cost-of-living-em.pdf',
  auCut: 'https://budget.gov.au/content/02-cost-of-living.htm',
  auGst: 'https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/how-gst-works',
};
const kindOf = url => (/taxfoundation\.org/.test(url) ? 'compiled' : 'official');
const fig = (rate, effective, source, extra = {}) => ({ rate, effective, source, sourceKind: kindOf(source), retrieved: R, ...extra });

/* ------------------------------------------------ United States ------------------------------------------------ */
// [code, name, rate on the last dollar of $100,000 of state taxable income (single filer), top rate, state base sales tax,
//  income source (default: the compiled 2026 table), note]
const US_STATES = [
  ['AL', 'Alabama', 5, 5, 4],
  ['AK', 'Alaska', 0, 0, 0, null, 'No state income tax or state sales tax; many boroughs and cities levy local sales tax.'],
  ['AZ', 'Arizona', 2.5, 2.5, 5.6, null, 'Flat rate. Sales tax is the transaction privilege tax.'],
  ['AR', 'Arkansas', 3.7, 3.7, 6.5, S.ar, 'Top rate cut from 3.9% to 3.7% (HB 1001, signed May 2026, from 1 January 2026).'],
  ['CA', 'California', 9.3, 13.3, 7.25, null, 'The 13.3% top rate includes the 1% Mental Health Services Tax above $1 million. Sales rate includes the statewide 1.25% local add-on.'],
  ['CO', 'Colorado', 4.4, 4.4, 2.9, null, 'Flat rate.'],
  ['CT', 'Connecticut', 5.5, 6.99, 6.35],
  ['DE', 'Delaware', 6.6, 6.6, 0, null, 'No sales tax; a gross receipts tax is paid by the seller.'],
  ['DC', 'District of Columbia', 8.5, 10.75, 6, null, 'General sales tax is 6% until 30 September 2027, then 7% (DC Office of Tax and Revenue notice).'],
  ['FL', 'Florida', 0, 0, 6],
  ['GA', 'Georgia', 4.99, 4.99, 4, S.ga, 'Flat rate cut from 5.19% to 4.99% (HB 463, from 1 January 2026).'],
  ['HI', 'Hawaii', 7.6, 11, 4, null, 'Sales tax is the general excise tax on gross receipts, including most services.'],
  ['ID', 'Idaho', 5.3, 5.3, 6],
  ['IL', 'Illinois', 4.95, 4.95, 6.25, null, 'Flat rate.'],
  ['IN', 'Indiana', 2.95, 2.95, 7, null, 'Flat rate; counties add their own income tax.'],
  ['IA', 'Iowa', 3.8, 3.8, 6, null, 'Flat rate.'],
  ['KS', 'Kansas', 5.58, 5.58, 6.5],
  ['KY', 'Kentucky', 3.5, 3.5, 6, null, 'Flat rate; many cities and counties add occupational taxes.'],
  ['LA', 'Louisiana', 3, 3, 5, null, 'Flat rate.'],
  ['ME', 'Maine', 7.15, 9.15, 5.5, S.me, 'Top rate includes the 2% surcharge on income above $1 million from 2026 (LD 2212).'],
  ['MD', 'Maryland', 4.75, 6.5, 6, null, 'Counties add a local income tax (about 2.25% to 3.3%).'],
  ['MA', 'Massachusetts', 5, 9, 6.25, null, 'The 9% top rate is the 4% surtax on income above about $1.1 million.'],
  ['MI', 'Michigan', 4.25, 4.25, 6, null, 'Flat rate; some cities add their own income tax.'],
  ['MN', 'Minnesota', 6.8, 9.85, 6.875],
  ['MS', 'Mississippi', 4, 4, 7],
  ['MO', 'Missouri', 4.7, 4.7, 4.225],
  ['MT', 'Montana', 5.65, 5.65, 0],
  ['NE', 'Nebraska', 4.55, 4.55, 5.5],
  ['NV', 'Nevada', 0, 0, 6.85],
  ['NH', 'New Hampshire', 0, 0, 0, null, 'No tax on wages or business profit of a person (the interest and dividends tax ended in 2025); no sales tax.'],
  ['NJ', 'New Jersey', 6.37, 10.75, 6.625],
  ['NM', 'New Mexico', 4.9, 5.9, 4.875, null, 'Sales tax is the gross receipts tax, which covers most services.'],
  ['NY', 'New York', 5.9, 10.9, 4, null, 'New York City and Yonkers add their own income tax.'],
  ['NC', 'North Carolina', 3.99, 3.99, 4.75, null, 'Flat rate.'],
  ['ND', 'North Dakota', 1.95, 2.5, 5],
  ['OH', 'Ohio', 2.75, 2.75, 5.75, null, 'Flat 2.75% above $26,050 from 2026; many cities add their own income tax.'],
  ['OK', 'Oklahoma', 4.5, 4.5, 4.5],
  ['OR', 'Oregon', 8.75, 9.9, 0],
  ['PA', 'Pennsylvania', 3.07, 3.07, 6, null, 'Flat rate; most municipalities add an earned income tax.'],
  ['RI', 'Rhode Island', 4.75, 5.99, 7],
  ['SC', 'South Carolina', 5.21, 5.21, 6, S.sc, 'Two rates from 2026 (H.4216): 1.99% under $30,000 and 5.21% above.'],
  ['SD', 'South Dakota', 0, 0, 4.2],
  ['TN', 'Tennessee', 0, 0, 7],
  ['TX', 'Texas', 0, 0, 6.25],
  ['UT', 'Utah', 4.45, 4.45, 6.1, S.ut, 'Flat rate cut from 4.5% to 4.45% (SB 60, from 1 January 2026). Sales rate includes the statewide 1.25% local add-on.'],
  ['VT', 'Vermont', 6.6, 8.75, 6],
  ['VA', 'Virginia', 5.75, 5.75, 5.3, null, 'Sales rate includes the statewide 1% local add-on.'],
  ['WA', 'Washington', 0, 0, 6.5, null, 'No tax on wages or business profit; a capital gains tax applies to large gains. Businesses pay the B&O tax on gross receipts.'],
  ['WV', 'West Virginia', 4.58, 4.58, 6, S.wv, 'Rates cut about 5% (SB 392, from 1 January 2026): top 4.82% to 4.58%.'],
  ['WI', 'Wisconsin', 5.3, 7.65, 5],
  ['WY', 'Wyoming', 0, 0, 4],
];
const US_FED_BANDS = [[0, 10], [12400, 12], [50400, 22], [105700, 24], [201775, 32], [256225, 35], [640600, 37]];
const usd100 = { amount: 100000, currency: 'USD' };

const us = [{
  code: 'US', name: 'United States (federal)', country: 'US', currency: 'USD',
  income: fig(22, '2026-01-01', S.irs, { basis: 'ref', at: usd100, top: 37, bands: US_FED_BANDS, means: 'Federal income tax: the 2026 rate on the last dollar of $100,000 of taxable income, single filer (10% to 37%). Self-employment tax (15.3% on most net earnings) is not included.' }),
  sales: fig(0, '2026-01-01', S.irs, { kind: 'none', note: 'There is no federal sales tax: see the state.' }),
}].concat(US_STATES.map(([s, name, rate, top, sales, src, note]) => ({
  code: 'US-' + s, name, country: 'US', parent: 'US', currency: 'USD',
  income: rate === 0 && top === 0
    ? fig(0, '2026-01-01', src || S.usTF, { basis: 'none', top: 0, means: name + ' has no state income tax on wages or self-employment income.' })
    : fig(rate, '2026-01-01', src || S.usTF, { basis: 'ref', at: usd100, top, means: `State income tax: the 2026 rate on the last dollar of $100,000 of state taxable income, single filer${rate === top ? '' : ` (the top rate is ${top}%)`}. Local income taxes are not included.` }),
  sales: fig(sales, '2026-07-01', S.usSalesTF, sales ? { kind: 'sales', note: 'State base rate; local sales taxes are added in most places.' } : { kind: 'none' }),
  ...(note ? { note } : {}),
})));

/* ------------------------------------------------ United Kingdom ------------------------------------------------ */
const gbp40 = { amount: 40000, currency: 'GBP' };
const ukVat = () => fig(20, CHECKED, S.ukVat, { kind: 'VAT', note: 'Standard rate; reduced (5%) and zero rates apply to some goods.' });
const uk = [
  { code: 'GB', name: 'United Kingdom (England, Wales, Northern Ireland)', country: 'GB', currency: 'GBP',
    income: fig(20, '2026-04-06', S.ukIncome, { basis: 'ref', at: gbp40, top: 45, bands: [[0, 0], [12570, 20], [50270, 40], [125140, 45]], means: 'Income tax for the 2026 to 2027 tax year: the basic rate, which applies to taxable income from £12,571 to £50,270 (higher rate 40%, additional rate 45%). The Personal Allowance shrinks above £100,000. Class 4 National Insurance is not included.' }),
    sales: ukVat() },
  { code: 'GB-SCT', name: 'Scotland', country: 'GB', currency: 'GBP',
    income: fig(21, '2026-04-06', S.ukScot, { basis: 'ref', at: gbp40, top: 48, bands: [[0, 0], [12570, 19], [16537, 20], [29526, 21], [43662, 42], [75000, 45], [125140, 48]], means: 'Scottish income tax for the 2026 to 2027 tax year: the intermediate rate, which applies from £29,527 to £43,662 (starter 19%, basic 20%, higher 42% from £43,663, advanced 45%, top 48%). National Insurance is not included.' }),
    sales: ukVat() },
];

/* ------------------------------------------------ European Union ------------------------------------------------ */
// [ISO code, name, currency, VAT standard rate, top income tax rate (2026), note]
const EU_LIST = [
  ['AT', 'Austria', 'EUR', 20, 55], ['BE', 'Belgium', 'EUR', 21, 53.5], ['BG', 'Bulgaria', 'EUR', 20, 10, 'Flat income tax.'],
  ['HR', 'Croatia', 'EUR', 25, 33, 'Top income tax rate depends on the municipality.'], ['CY', 'Cyprus', 'EUR', 19, 35], ['CZ', 'Czechia', 'CZK', 21, 23],
  ['DK', 'Denmark', 'DKK', 25, 60.5, 'The 60.5% top rate applies only above DKK 2.8 million (new bracket in 2026).'], ['EE', 'Estonia', 'EUR', 24, 22, 'Flat income tax; the planned rise to 24% for 2026 was cancelled.'],
  ['FI', 'Finland', 'EUR', 25.5, 45, 'Combined state and municipal top rate as compiled; the government describes the highest marginal rate on earned income, with other charges, as about 52% from 2026.'],
  ['FR', 'France', 'EUR', 20, 55.4], ['DE', 'Germany', 'EUR', 19, 47.5, 'Top rate 45% plus the solidarity surcharge.'], ['GR', 'Greece', 'EUR', 24, 44],
  ['HU', 'Hungary', 'HUF', 27, 15, 'Flat income tax.'], ['IE', 'Ireland', 'EUR', 23, 51, 'Top rate 40% plus USC 8%, plus the 3% USC surcharge on self-employed income above EUR 100,000 (an employee\'s top rate is 48%).'], ['IT', 'Italy', 'EUR', 22, 47.2, 'Includes typical regional and municipal surcharges.'],
  ['LV', 'Latvia', 'EUR', 21, 36], ['LT', 'Lithuania', 'EUR', 21, 32], ['LU', 'Luxembourg', 'EUR', 17, 45.8],
  ['MT', 'Malta', 'EUR', 18, 35], ['NL', 'Netherlands', 'EUR', 21, 49.5], ['PL', 'Poland', 'PLN', 23, 36, 'Top rate 32% plus the 4% solidarity levy.'],
  ['PT', 'Portugal', 'EUR', 23, 53, 'Top rate 48% plus the solidarity surcharge.'], ['RO', 'Romania', 'RON', 21, 10, 'Flat income tax.'], ['SK', 'Slovakia', 'EUR', 23, 35],
  ['SI', 'Slovenia', 'EUR', 22, 50], ['ES', 'Spain', 'EUR', 21, 54, 'Combined state and regional top rate; it differs by region.'], ['SE', 'Sweden', 'SEK', 25, 52.3, 'Includes the average municipal rate.'],
];
const eu = EU_LIST.map(([code, name, currency, vat, top, note]) => ({
  code, name, country: code, currency,
  income: fig(top, '2026-01-01', code === 'EE' ? S.ee : S.euTop, { basis: 'top', top, means: `The 2026 top statutory personal income tax rate (${name}), central and local rates and surtaxes combined; social contributions are not included. Most people pay a lower rate: an admin will usually want to set the team's own.` }),
  sales: fig(vat, '2026-07-13', S.euVat, { kind: 'VAT', note: 'Standard rate; reduced rates apply to some goods and services.' }),
  ...(note ? { note } : {}),
}));

/* ------------------------------------------------ Canada ------------------------------------------------ */
const cad100 = { amount: 100000, currency: 'CAD' };
// [code, name, bands, sales kind, sales parts, note]
const CA_LIST = [
  ['NL', 'Newfoundland and Labrador', [[0, 8.7], [44678, 14.5], [89354, 15.8], [159528, 17.8], [223340, 19.8], [285319, 20.8], [570638, 21.3], [1141275, 21.8]], 'HST', { HST: 15 }],
  ['PE', 'Prince Edward Island', [[0, 9.5], [33928, 13.47], [65820, 16.6], [106890, 17.62], [142520, 19], [200000, 20]], 'HST', { HST: 15 }],
  ['NS', 'Nova Scotia', [[0, 8.79], [30995, 14.95], [61991, 16.67], [97417, 17.5], [157124, 21]], 'HST', { HST: 14 }, 'HST fell from 15% to 14% on 1 April 2025.'],
  ['NB', 'New Brunswick', [[0, 9.4], [52333, 14], [104666, 16], [193861, 19.5]], 'HST', { HST: 15 }],
  ['QC', 'Quebec', [[0, 14], [54345, 19], [108680, 24], [132245, 25.75]], 'GST+QST', { GST: 5, QST: 9.975 }, 'Quebec residents\' federal tax is reduced by the 16.5% Quebec abatement.'],
  ['ON', 'Ontario', [[0, 5.05], [53891, 9.15], [107785, 11.16], [150000, 12.16], [220000, 13.16]], 'HST', { HST: 13 }, 'Ontario\'s surtax (on Ontario tax above set amounts) can raise the effective provincial rate at this income; it is not included.'],
  ['MB', 'Manitoba', [[0, 10.8], [47564, 12.75], [101200, 17.4]], 'GST+PST', { GST: 5, PST: 7 }, 'Manitoba\'s PST is the retail sales tax; it applies to goods and some services only.'],
  ['SK', 'Saskatchewan', [[0, 10.5], [54532, 12.5], [155805, 14.5]], 'GST+PST', { GST: 5, PST: 6 }, 'PST applies to goods and some services only.'],
  ['AB', 'Alberta', [[0, 8], [61200, 10], [154259, 12], [185111, 13], [246813, 14], [370220, 15]], 'GST', { GST: 5 }],
  ['BC', 'British Columbia', [[0, 5.6], [50363, 7.7], [100728, 10.5], [115648, 12.29], [140430, 14.7], [190405, 16.8], [265545, 20.5]], 'GST+PST', { GST: 5, PST: 7 }, 'PST applies to goods and some services only.'],
  ['YT', 'Yukon', [[0, 6.4], [58523, 9], [117045, 10.9], [181440, 12.8], [500000, 15]], 'GST', { GST: 5 }],
  ['NT', 'Northwest Territories', [[0, 5.9], [53003, 8.6], [106009, 12.2], [172346, 14.05]], 'GST', { GST: 5 }],
  ['NU', 'Nunavut', [[0, 4], [55801, 7], [111602, 9], [181439, 11.5]], 'GST', { GST: 5 }],
];
const bandAt = (bands, amount) => { let r = null; for (const [from, rate] of bands) if (amount > from || (from === 0 && amount >= 0)) r = rate; return bands.length && amount < 0 ? bands[0][1] : r; };
const CA_FED = [[0, 14], [58523, 20.5], [117045, 26], [181440, 29], [258482, 33]];
const ca = [{
  code: 'CA', name: 'Canada (federal)', country: 'CA', currency: 'CAD',
  income: fig(bandAt(CA_FED, 100000), '2026-01-01', S.caIncome, { basis: 'ref', at: cad100, top: 33, bands: CA_FED, means: 'Federal income tax for 2026: the rate on the last dollar of C$100,000 of taxable income (14% to 33%). CPP contributions are not included.' }),
  sales: fig(5, CHECKED, S.caSales, { kind: 'GST', parts: { GST: 5 }, note: 'GST only; in a province with HST or PST, see the province.' }),
}].concat(CA_LIST.map(([p, name, bands, kind, parts, note]) => {
  const sales = Math.round(Object.values(parts).reduce((a, b) => a + b, 0) * 1e4) / 1e4, rate = bandAt(bands, 100000);
  return {
    code: 'CA-' + p, name, country: 'CA', parent: 'CA', currency: 'CAD', ...(p === 'QC' ? { parentShare: 0.835 } : {}),
    income: fig(rate, '2026-01-01', p === 'QC' ? S.qc : S.caIncome, { basis: 'ref', at: cad100, top: bands[bands.length - 1][1], bands, means: `${name} income tax for 2026: the rate on the last dollar of C$100,000 of taxable income (${bands[0][1]}% to ${bands[bands.length - 1][1]}%), on top of federal tax.` }),
    sales: fig(sales, CHECKED, S.caSales, { kind, parts, note: kind === 'HST' ? 'HST: one tax that includes the 5% GST.' : 'The whole rate charged here.' }),
    ...(note ? { note } : {}),
  };
}));

/* ------------------------------------------------ Australia ------------------------------------------------ */
const aud100 = { amount: 100000, currency: 'AUD' };
const AU_BANDS = [[0, 0], [18200, 15], [45000, 30], [135000, 37], [190000, 45]];
const auGst = () => fig(10, CHECKED, S.auGst, { kind: 'GST', parts: { GST: 10 }, note: 'Federal; the same everywhere in Australia. Unchanged since July 2000.' });
const AU_LIST = [['NSW', 'New South Wales'], ['VIC', 'Victoria'], ['QLD', 'Queensland'], ['WA', 'Western Australia'], ['SA', 'South Australia'], ['TAS', 'Tasmania'], ['ACT', 'Australian Capital Territory'], ['NT', 'Northern Territory']];
const au = [{
  code: 'AU', name: 'Australia (federal)', country: 'AU', currency: 'AUD',
  income: fig(30, '2026-07-01', S.auRates, { basis: 'ref', at: aud100, top: 45, bands: AU_BANDS, means: 'Resident income tax for 2026-27: the rate on the last dollar of A$100,000 of taxable income (15% from A$18,201, the first rate cut from 16% on 1 July 2026; 30%; 37%; 45%). The 2% Medicare levy is not included.' }),
  sales: auGst(),
  note: 'The first rate falls again to 14% on 1 July 2027 (budget.gov.au).',
}].concat(AU_LIST.map(([s, name]) => ({
  code: 'AU-' + s, name, country: 'AU', parent: 'AU', currency: 'AUD',
  income: fig(0, '2026-07-01', S.auCut, { basis: 'none', top: 0, means: 'Australian states and territories levy no income tax: income tax is federal (see Australia).' }),
  sales: auGst(),
})));

/* ------------------------------------------------ the table ------------------------------------------------ */
const deepFreeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const TABLE = deepFreeze([...us, ...uk, ...eu, ...ca, ...au]);
const BY = new Map(TABLE.map(r => [r.code, r]));
const KINDS = ['income', 'sales'];
const round = n => Math.round(n * 1e4) / 1e4;
const key = code => String(code == null ? '' : code).trim().toUpperCase();

// Every region, in the table's order (US, UK, EU, Canada, Australia); a country's regions with { country }.
export const list = (opts = {}) => (opts.country ? TABLE.filter(r => r.country === key(opts.country)) : TABLE.slice());
export const region = code => BY.get(key(code)) || null;

// An admin's override for a region and kind: { [code]: { income: { rate, effective?, note? }, sales: {...} } }. One without
// a usable rate (a number from 0 to 100) is ignored.
function override(code, kind, overrides) {
  const o = overrides && typeof overrides === 'object' ? (overrides[key(code)] || overrides[code]) : null, x = o && o[kind];
  if (!x || typeof x !== 'object') return null;
  const rate = typeof x.rate === 'number' ? x.rate : typeof x.rate === 'string' && x.rate.trim() !== '' ? Number(x.rate) : NaN;
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? { rate, effective: typeof x.effective === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.effective) ? x.effective : null, note: typeof x.note === 'string' ? x.note : '' } : null;
}

// Everything known about a region's rate of one kind: the rate (with the parent's, when asked, for income), its basis and
// meaning, its date and source, and whether it is the team's override. null for an unknown region or kind.
export function info(code, kind, opts = {}) {
  const r = region(code);
  if (!r || !KINDS.includes(kind)) return null;
  const own = r[kind], ov = override(r.code, kind, opts.overrides);
  let rate = ov ? ov.rate : own.rate;
  const out = ov
    ? { code: r.code, kind, rate, basis: kind === 'income' ? own.basis : undefined, means: ov.note || 'The team\'s own rate, set by an admin.', effective: ov.effective, source: '', sourceKind: 'team', retrieved: null, overridden: true, table: own.rate }
    : { code: r.code, kind, rate, basis: own.basis, means: own.means || own.note || '', effective: own.effective, source: own.source, sourceKind: own.sourceKind, retrieved: own.retrieved, overridden: false };
  if (kind === 'sales') { out.salesKind = own.kind; if (own.parts && !ov) out.parts = { ...own.parts }; }
  if (kind === 'income' && opts.withParent && r.parent) {
    const p = info(r.parent, 'income', { overrides: opts.overrides }), share = typeof r.parentShare === 'number' ? r.parentShare : 1;
    out.parent = { code: r.parent, rate: p.rate, share, effective: p.effective, source: p.source };
    out.rate = round(rate + p.rate * share);
  }
  return out;
}

// The rate (percent) for a region and kind ('income' or 'sales'); null for an unknown region or kind.
export const rate = (code, kind, opts) => { const i = info(code, kind, opts); return i ? i.rate : null; };
export const date = (code, kind, opts) => { const i = info(code, kind, opts); return i ? i.effective : null; };
export const source = (code, kind, opts) => { const i = info(code, kind, opts); return i ? i.source : null; };

// The marginal rate of the band an amount of taxable income falls in (a band includes its upper bound); null where the
// region has no bands.
export function bandRate(code, amount) {
  const r = region(code), b = r && r.income.bands;
  return b && Number.isFinite(Number(amount)) ? bandAt(b, Number(amount)) : null;
}

const toDay = d => {
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  if (typeof d === 'number') return new Date(d).toISOString().slice(0, 10);
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
};
// Whether a date is more than `months` months before `asOf` (both 'YYYY-MM-DD').
export function older(effective, asOf, months = 12) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective || '')) return false;
  const [y, m, d] = effective.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  const limit = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
  return toDay(asOf) > limit;
}
// Whether a region's figure is stale: more than `months` (12) months past the date it is right for. An override without a
// date is the admin's own and is never stale; an unknown region is not stale.
export function isStale(code, kind, asOf, months = 12, opts = {}) {
  const i = info(code, kind, opts);
  return !!i && !!i.effective && older(i.effective, asOf, months);
}

// The team's buffer on top of an income planning rate, on its own line. An admin may set 0 to 20 points; anything else is
// the default.
export function withBuffer(planning, buffer = BUFFER_DEFAULT) {
  const b = typeof buffer === 'number' && Number.isFinite(buffer) && buffer >= 0 && buffer <= 20 ? buffer : BUFFER_DEFAULT;
  const r = Number(planning) || 0;
  return { rate: round(r), buffer: round(b), total: round(r + b) };
}
// What to set aside from profit in a region: the income planning rate (and the parent's, when asked), the buffer and the
// total, with the rate's date and source. Never used for what a client is charged.
export function setAside(code, opts = {}) {
  const i = info(code, 'income', opts);
  if (!i) return null;
  return { ...withBuffer(i.rate, opts.buffer === undefined ? BUFFER_DEFAULT : opts.buffer), basis: i.basis, means: i.means, effective: i.effective, source: i.source, sourceKind: i.sourceKind, overridden: i.overridden, ...(i.parent ? { parent: i.parent } : {}) };
}
// What a client is charged in a region (VAT, GST, HST, sales tax): the real rate, never with the buffer.
export function charge(code, opts = {}) {
  const i = info(code, 'sales', { overrides: opts.overrides });
  return i ? { rate: i.rate, kind: i.salesKind, parts: i.parts, effective: i.effective, source: i.source, sourceKind: i.sourceKind, overridden: i.overridden } : null;
}
