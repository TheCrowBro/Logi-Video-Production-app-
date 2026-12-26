// The privacy policy page, its link from Settings → General → About & Licence, and the Android package's agreement with the site.
const { chromium } = require('playwright');
const { acceptTerms, openSetting, TERMS_VERSION } = require('../helpers.cjs');
const fs = require('fs');
const ROOT = process.env.VDEX_ROOT;
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });

  // The policy page itself
  const r = await page.goto(BASE + 'privacy.html');
  ok('privacy.html is served', !!r && r.status() === 200);
  ok('it is titled as the privacy policy', /privacy/i.test(await page.title()));
  const text = await page.evaluate(() => document.body.innerText);
  ok('it carries a last-updated date', /Last updated \d{1,2} \w+ \d{4}/.test(text));
  for (const s of ['Open-Meteo', 'OpenStreetMap', 'Dropbox', 'Google', 'Microsoft', 'Stripe', 'Resend', 'licence server', 'Camera', 'Microphone', 'Location']) ok(`it covers ${s}`, text.includes(s));
  ok('it fits a phone without sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  ok('its back link returns to the app', (await page.locator('a.back').getAttribute('href')) === './');
  ok('it points to the terms of service', (await page.locator('a[href="terms.html"]').count()) >= 1);

  // The terms of service page
  const rt = await page.goto(BASE + 'terms.html');
  ok('terms.html is served', !!rt && rt.status() === 200);
  ok('it is titled as the terms of service', /terms of service/i.test(await page.title()));
  const terms = await page.evaluate(() => document.body.innerText);
  ok('it carries a last-updated date', /Last updated \d{1,2} \w+ \d{4}/.test(terms));
  for (const [what, re] of [['no warranty', /as is/i], ['limits on liability', /liability/i], ['backups being the user\u2019s job', /backups/i], ['invoices and payments', /Pay buttons/], ['safety-critical use of the tools', /safety/i], ['other services\u2019 own terms', /their own terms/i], ['rights the law keeps', /cannot be changed by agreement|cannot be taken away/i]]) ok(`it covers ${what}`, re.test(terms));
  ok('it fits a phone without sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  ok('the no-warranty and liability sections stand out in their own box, reachable by a link', await page.evaluate(() => { const b = document.getElementById('liability'); return !!b && /merchantability/.test(b.innerText) && /negligence/.test(b.innerText) && getComputedStyle(b).borderTopStyle === 'solid'; }));
  ok('it links the privacy policy and back to the app', (await page.locator('a[href="privacy.html"]').count()) >= 1 && (await page.locator('a.back').getAttribute('href')) === './');

  // The two documents agree with each other and with the app: one date, the version people are asked to agree to,
  // sections that exist wherever one is named, and no company named as the seller that nobody has confirmed.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dated = t => { const m = /Last updated (\d{1,2}) (\w+) (\d{4})/.exec(t); return m ? `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  // The privacy policy is shown to inform and is not agreed to (js/terms.js), so a change to it alone (17 December 2026:
  // the record of licence buyers) moves its date and not the terms' version, which would ask everyone to agree again.
  ok('the terms carry the version everyone is asked to agree to, and the privacy policy is as new as the terms or newer', !!dated(terms) && TERMS_VERSION.startsWith(dated(terms)) && !!dated(text) && dated(text) >= dated(terms), `${dated(terms)} / ${dated(text)} / ${TERMS_VERSION}`);
  const named = (t, top) => [...t.matchAll(/\b[Ss]ections? (\d+)(?:\.\d)?(?:(?: to | and )(\d+)(?:\.\d)?)?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean).map(Number).filter(n => n < 1000 && (n < 1 || n > top)); // 1789.3 is California's Civil Code, not a section of ours
  const sectionsOf = t => [...t.matchAll(/^\s*(\d+)\. \S/gm)].map(m => Number(m[1]));
  ok('every section the terms name exists (1 to 21, in order)', JSON.stringify(sectionsOf(terms)) === JSON.stringify(Array.from({ length: 21 }, (_, i) => i + 1)) && named(terms.replace(/section 1789\.3/g, ''), 21).length === 0, named(terms, 21).join(', '));
  ok('…and every section the privacy policy names (1 to 10)', JSON.stringify(sectionsOf(text)) === JSON.stringify(Array.from({ length: 10 }, (_, i) => i + 1)) && named(text, 10).length === 0, sectionsOf(text).join(', '));
  ok('the policy lists what changed, newest first, starting with its own date', await (async () => { await page.goto(BASE + 'privacy.html'); const first = await page.locator('#changes li').first().innerText(); return dated('Last updated ' + first.split('.')[0]) === dated(text) && (await page.locator('a[href="#changes"]').count()) === 1; })());
  ok('neither document names a seller nobody has confirmed, or gives an address or a phone number of the publisher', !/Link, LLC/.test(terms + text) && /postal address and phone number are available upon request/.test(terms) && /postal address and phone number are available upon request/.test(text) && !/\+?\d[\d ().-]{8,}\d/.test((terms + text).replace(/Complaint Assistance Unit[^\n]*/g, ''))); // the one number in the terms is the state's consumer office, in that sentence
  ok('the policy carries Google\'s Limited Use statement, the rounded weather coordinates and what Open-Meteo keeps', /will adhere to the Google API Services User Data Policy, including the Limited Use requirements/.test(text) && /rounded to two decimal places/.test(text) && /server logs, which can include coordinates, for up to 90 days/.test(text));
  const del = await (await page.goto(BASE + 'delete-account.html')).text();
  ok('the deletion page says what else is held, that erasing comes before uninstalling, and what a computer with the code does', /We also have your order in our Stripe account, our record of your licence on our own computer, and emails you sent us/.test(del) && /Erase all data on this device before you uninstall\. Uninstalling alone can leave them on the device\./.test(del) && /puts itself back at its next weekly check/.test(del) && /within 30 days/.test(del) && !/and Google keep/.test(del));

  // Reachable from the app, and kept offline with it
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(() => window.logiGo('settings'));
  await openSetting(page, 'About & Licence');
  const link = page.locator('details.settings-section:has(> summary:has-text("About")) a[href="privacy.html"]');
  ok('Settings → General → About & Licence links the privacy policy', (await link.count()) === 1 && /Privacy policy/.test(await link.innerText()));
  const [popup] = await Promise.all([ctx.waitForEvent('page'), link.click()]);
  await popup.waitForLoadState();
  ok('the link opens the policy page', /privacy\.html$/.test(popup.url()), popup.url());
  await popup.close();
  const tlink = page.locator('details.settings-section:has(> summary:has-text("About")) a[href="terms.html"]');
  ok('Settings → General → About & Licence links the terms of service', (await tlink.count()) === 1 && /Terms of service/.test(await tlink.innerText()));
  const [tpop] = await Promise.all([ctx.waitForEvent('page'), tlink.click()]);
  await tpop.waitForLoadState();
  ok('the link opens the terms page', /terms\.html$/.test(tpop.url()), tpop.url());
  await tpop.close();
  ok('About says when the terms were accepted on this device', /You agreed to the terms of service on this device on /.test(await page.locator('details.settings-section:has(> summary:has-text("About"))').innerText()));
  await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 });
  const cachedPolicy = await page.evaluate(async () => { const c = await caches.open('logi-dev'); return !!(await c.match(new URL('privacy.html', location.href).href)) && !!(await c.match(new URL('terms.html', location.href).href)); });
  ok('the policy and the terms are part of the offline set', cachedPolicy);

  // The Android package and the site agree
  const links = JSON.parse(fs.readFileSync(ROOT + '/.well-known/assetlinks.json', 'utf8'));
  const twa = JSON.parse(fs.readFileSync(ROOT + '/android/twa-manifest.json', 'utf8'));
  const version = /VERSION = '([^']+)'/.exec(fs.readFileSync(ROOT + '/js/version.js', 'utf8'))[1];
  const gradle = fs.readFileSync(ROOT + '/android/app/build.gradle', 'utf8');
  ok('asset links name the Android package', links[0].target.package_name === twa.packageId, twa.packageId);
  ok('asset links carry certificate fingerprints', links[0].target.sha256_cert_fingerprints.length > 0 && links[0].target.sha256_cert_fingerprints.every(f => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)));
  ok('the Android app opens the site at its own address', twa.host === 'vdex.crowmade.app' && twa.startUrl.startsWith('/index.html'));
  ok('the Android version matches the app version', twa.appVersionName === version, `${twa.appVersionName} vs ${version}`);
  ok('the Android project carries the same version', gradle.includes(`versionName "${version}"`));
  ok('the Android app targets Android 16 (API 36), as Google Play requires', /targetSdkVersion 36/.test(gradle));
  ok('only the encrypted upload key is in the tree', fs.existsSync(ROOT + '/android/upload-key.keystore.enc') && !fs.existsSync(ROOT + '/android/upload-key.keystore'));
  ok('the store kit has the icon and feature graphic', fs.existsSync(ROOT + '/store/android/icon-512.png') && fs.existsSync(ROOT + '/store/android/feature-graphic.jpg'));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + e.message); process.exit(1); });
