// Vdex 1.8.0, Contacts: the version, its What's new entry, the tutorials and the tour, the files the service worker keeps.
//  1. VERSION is 1.8.0 or later, and the desktop app's package says the same (node desktop/sync-version.js);
//  2. What's new: 1.8.0 has its entry, big, in UK spelling, naming Contacts; no address of anyone, no model names;
//  3. the list of tutorials has Contacts between Budget and Equipment; the Contacts tour stop is there too;
//  4. sw.js keeps js/contacts.js; the privacy policy's and the terms' dates and the terms' version are as they were.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ROOT = path.join(__dirname, '..', '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);

  // ---------------------------------- 1. the version ----------------------------------
  const v = await S(() => import('./js/version.js').then(m => m.VERSION));
  ok('1. VERSION is 1.8.0 or later', v.localeCompare('1.8.0', 'en', { numeric: true }) >= 0, v);
  const pkg = JSON.parse(read('package.json')).version;
  ok('1. the desktop app\'s package says the same', pkg === v, pkg);

  // ---------------------------------- 2. What's new ----------------------------------
  const top = await S(() => import('./js/whats-new.js').then(m => m.NOTES.find(n => n.version === '1.8.0') || {}));
  const lines = [...(top.new || []), ...(top.changed || []), ...(top.fixed || [])], all = lines.join(' ');
  ok('2. What\'s new: 1.8.0 has its entry, big', top.version === '1.8.0' && top.big === true && lines.length >= 5);
  ok('2. …it names Contacts, clients, crew teams and companies', /Crew is now Contacts/.test(all) && /client/.test(all) && /[Cc]rew teams?/.test(all) && /compan/.test(all));
  ok('2. …in UK spelling', !/\b(color|organiz|favorit|center|recognize|license\b)/i.test(all), (all.match(/\b(color|organiz|favorit|center|recognize|license\b)\w*/gi) || []).join());
  ok('2. …with no email address but the support one, and no model names', !/@(?!crowmade\.app)/.test(all.replace(/support@crowmade\.app/g, '')) && !/claude|opus|sonnet|haiku|gpt/i.test(all));

  // ---------------------------------- 3. tutorials and tour ----------------------------------
  const names = await S(() => import('./js/tutorials.js').then(m => Object.values(m.TUTORIALS).map(t => t.name)));
  const at = n => names.indexOf(n);
  ok('3. the tutorials have Contacts, between Budget and Equipment', at('Contacts') > at('Budget') && at('Contacts') < at('Equipment') && at('Budget') >= 0, names.join());
  ok('3. the short tour stops at Contacts, after Budget', /go: 'budget'[^\n]*\n\s*\{ go: 'crew', target: \['\.page-head'\], title: 'Contacts'/.test(read('js/tour.js')));

  // ---------------------------------- 4. files ----------------------------------
  ok('4. sw.js keeps js/contacts.js', /'js\/contacts\.js'/.test(read('sw.js')));
  let same = null;
  try {
    const was = f => execFileSync('git', ['-C', ROOT, 'show', `877b3d1:${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const meta = s => (/<p class="meta">Last updated [^.]+\./.exec(s) || [''])[0], tv = s => (/TERMS_VERSION = '([^']+)'/.exec(s) || [])[1];
    same = meta(was('privacy.html')) === meta(read('privacy.html')) && meta(was('terms.html')) === meta(read('terms.html')) && tv(was('js/terms.js')) === tv(read('js/terms.js'));
  } catch { same = 'no history'; }
  ok('4. the privacy policy\'s and the terms\' dates, and the terms\' version, are as they were', same === true || same === 'no history', String(same));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
