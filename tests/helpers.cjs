// Shared by the browser specs. The specs test the app, not its terms gate or its PIN set-up (specs 85 and 109 do
// that), so they accept the current terms and skip the PIN set-up before the page loads, the way a returning user
// already has. The skip flag never affects a PIN that exists: the lock screen is tested by specs 10 and 11.
const fs = require('fs'), path = require('path');
const TERMS_VERSION = /TERMS_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'js', 'terms.js'), 'utf8'))[1];
const record = JSON.stringify({ v: TERMS_VERSION, at: '2026-11-01T12:00:00.000Z' });
exports.TERMS_VERSION = TERMS_VERSION;
exports.TERMS_RECORD = record;
// What's new opens by itself after a big update (js/whats-new.js): a returning user has seen this version's notes.
const VERSION = /VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'js', 'version.js'), 'utf8'))[1];
exports.VERSION = VERSION;
exports.acceptTerms = () => ({ content: `try { localStorage.setItem('logi-terms', ${JSON.stringify(record)}); localStorage.setItem('logi-lock-setup', 'skip'); if (!localStorage.getItem('vdex-seen-version')) localStorage.setItem('vdex-seen-version', ${JSON.stringify(VERSION)}); } catch (e) {}` });
// The Team page's groups are closed until they are opened (js/pages/team.js; spec 485 tests that): the org specs that use
// this look at the cards in them, on a device where somebody has opened them all.
exports.teamGroupsOpen = () => ({ content: `try { if (localStorage.getItem('logi-team-open') === null) localStorage.setItem('logi-team-open', JSON.stringify(['chat', 'devices', 'files', 'money', 'people', 'planning', 'team'])); } catch (e) {}` });
// Picks a crew role in the open form (Crew, or hiring someone for a booking) the way a person does: the Role button
// opens the menu of roles, the search box finds the role by its name, and a tap chooses it.
exports.chooseRole = async (page, name) => {
  await page.locator('.sheet form button[data-key="role"]').click();
  await page.locator('.role-menu .search').fill(name);
  await page.locator('.role-results .role-opt').filter({ has: page.locator('.role-name', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) }).first().click();
  await page.locator('.role-menu').waitFor({ state: 'detached' });
};
// Opens a Settings section by its exact title, together with the group it sits in (General, Work & billing), the way
// a link into Settings does, and scrolls to it. The page must already be on Settings.
exports.openSetting = (page, title) => page.evaluate(t => { const d = [...document.querySelectorAll('details.settings-section, details.settings-group')].find(x => x.querySelector(':scope > summary .ss-title')?.textContent === t); if (!d) throw new Error('no Settings section ' + t); for (let p = d; p; p = p.parentElement && p.parentElement.closest('details')) p.open = true; d.scrollIntoView(); }, title);
// The top bar holds the lock and the hamburger; the page's tutorial (#helpBtn), Install (#installBtn), text size and
// theme (#displayBtn) and storage (#cloudBtn) are rows of the menu behind the hamburger. openMenu opens it if it is
// closed; menuClick opens it and taps a row, as a person would.
exports.openMenu = async page => { if (!(await page.locator('#menu').isVisible())) await page.locator('#menuBtn').click(); await page.locator('#menu').waitFor({ state: 'visible' }); };
exports.menuClick = async (page, row) => { await exports.openMenu(page); await page.locator(row).click(); };
// The licence server's signatures, made with the test run's key, whose public half tests/run.mjs puts in the page
// under test: a sign-in token ('web') or a store app's place receipt ('active'), as cloudflare/worker.mjs signs them.
// The page counts nothing else as a sign-in (js/licence-web.js).
exports.shopSign = async (kind, value) => {
  const codes = require(path.join(__dirname, '..', 'desktop', 'licence-codes.js'));
  if (!process.env.VDEX_STATUS_KEY) throw new Error('run the specs with node tests/run.mjs: they need the test run\'s key');
  return codes.signNote(kind, await codes.importPrivate(process.env.VDEX_STATUS_KEY), 2, value);
};
// The page's More menu (js/util.js moreButton): open it and choose a tool by its name.
// Press and hold an element (a phone's long press: util.js holdDelete wants three seconds), at its middle or at
// { x, y } inside it, and let go. Use a context made with { isMobile: true, hasTouch: true } so it is a phone.
exports.holdPress = async (page, locator, { ms = 3300, x = null, y = null } = {}) => {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  await page.mouse.move(b.x + (x ?? b.width / 2), b.y + (y ?? Math.min(b.height / 2, 20)));
  await page.mouse.down(); await new Promise(r => setTimeout(r, ms)); await page.mouse.up();
};
exports.moreTool = async (page, name, scope = '#page') => {
  if (!(await page.locator('.more-menu').count())) await page.locator(`${scope} .more-btn`).first().click();
  await page.locator('.more-menu').waitFor({ state: 'visible' });
  await page.getByRole('menuitem', { name }).first().click();
};
// A fold on a booking's page (spec 178) opened, with any fold around it, e.g. openTwirl(page, 'bk-kit').
exports.openTwirl = (page, id) => page.evaluate(i => { const d = document.getElementById(i); for (let x = d && d.closest('details'); x; x = x.parentElement && x.parentElement.closest('details')) x.open = true; }, id);
// The call sheet and the stripboard each have a fold of their own on a booking's page, with a button that opens the page.
exports.openCallSheet = async page => { await exports.openTwirl(page, 'bk-callsheet'); await page.locator('#bk-callsheet .twirl-body button').click(); };
exports.openBoard = async page => { await exports.openTwirl(page, 'bk-strip'); await page.locator('#bk-strip .sb-open2').click(); };
// Whether More (in scope) holds an item of that name; the menu is closed again.
exports.moreHas = async (page, name, scope = '#page') => {
  await page.locator(`${scope} .more-btn`).first().click(); await page.locator('.more-menu').waitFor({ state: 'visible' });
  const n = await page.getByRole('menuitem', { name, exact: true }).count(); await page.keyboard.press('Escape'); return n > 0;
};
