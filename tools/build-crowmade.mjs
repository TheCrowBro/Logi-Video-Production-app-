// Pages for crowmade.app (the Cloudflare Pages project "crowmade"): the home page listing every app, plus the Vdex and
// Valheim Easy Server pages. Writes crowmade/index.html, crowmade/vdex/index.html and crowmade/valheim/index.html; the
// images beside them, and crowmade/_redirects, are plain files in crowmade/.
//   node tools/build-crowmade.mjs
// Little Journee's pages (/journee/) are not here: they are a Worker of their own on crowmade.app/journee, published from the
// Children-Schedule-App repository. Vdex itself lives at vdex.crowmade.app (this repository's own website).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRICE, RATES, withTax } from '../js/tax.js';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'crowmade');
const SUPPORT = 'support@crowmade.app';
const VDEX = 'https://vdex.crowmade.app/';
const TOURBOOK = 'https://tourbook.crowmade.app/'; // its own Worker, from TheCrowBro/Gdex
const BUDGET = 'https://budgie.crowmade.app/'; // the Worker "budgie", published from TheCrowBro/BudgetApp
const BUDGET_DL = 'https://budgie.crowmade.app/download/'; // served by the budgie Worker
const VES = 'https://github.com/TheCrowBro/Valheim-Easy-Server-'; // public: the app updates itself from its releases
const VES_DL = `${VES}/releases/latest/download/`;
// The Vdex license's price with tax where the law asks for the whole price (js/tax.js, as on vdex.crowmade.app/download.html).
const EU = Object.keys(RATES).filter(c => c !== 'GB' && c !== 'AU').map(c => Number(withTax(c).total));
const TAXED = `${withTax('GB').total} US dollars in the UK, ${withTax('AU').total} in Australia, and ${Math.min(...EU).toFixed(2)} to ${Math.max(...EU).toFixed(2)} in the EU, depending on the country`;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The look: the same warm paper, serif headings and colors as Little Journee's pages (served by their own Worker), so the
// site reads as one place. Design decisions for these pages are the "Cloudflare Website Maintenance" session's (CLAUDE.md).
const CSS = `:root{--bg:#f6f2ec;--card:#fffdf9;--ink:#4a4337;--mute:#6b6354;--brand:#64759f;--brand-ink:#fff;--line:#e8e1d5;--soft:#efe9df;--ok:#3f7d55;--wait:#9a6a1f}
@media (prefers-color-scheme:dark){:root{--bg:#1e1b17;--card:#2a2621;--ink:#f1ebe2;--mute:#b8ad9d;--brand:#9fb0d8;--brand-ink:#1e1b17;--line:#3b352d;--soft:#24211c;--ok:#8cc7a0;--wait:#e0b56e}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
a{color:var(--brand)}a:focus-visible,.btn:focus-visible{outline:3px solid var(--brand);outline-offset:3px;border-radius:6px}
h1,h2,h3{font-family:Georgia,"Iowan Old Style","Palatino Linotype",serif;font-weight:normal;line-height:1.2;margin:1.6em 0 .5em}
h1{font-size:2.4em;margin:0}h2{font-size:1.55em}h3{font-size:1.15em;margin:0 0 .3em}p{margin:.6em 0}
.wrap{max-width:880px;margin:0 auto;padding:28px 16px 40px}
header.top{border-bottom:1px solid var(--line);background:var(--bg)}
header.top .in{max-width:880px;margin:0 auto;display:flex;align-items:center;gap:8px 20px;padding:12px 16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:9px;text-decoration:none;color:var(--ink);font-family:Georgia,serif;font-size:1.2em}.brand svg{width:26px;height:26px;color:var(--ink)}
header.top nav{margin-left:auto;display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}header.top nav::-webkit-scrollbar{display:none}
header.top nav a{white-space:nowrap;font-size:.93em;color:var(--mute);text-decoration:none;padding:6px 10px;border-radius:999px}
header.top nav a:hover{color:var(--ink);background:var(--soft)}header.top nav a[aria-current]{color:var(--ink);background:var(--soft);font-weight:600}
@media (max-width:600px){header.top nav{margin-left:-10px;width:calc(100% + 10px)}}
.lead{font-size:1.2em;color:var(--mute);max-width:36em}
.hero{display:flex;gap:22px;align-items:center;margin:4px 0 18px}.hero>img{width:112px;height:112px;border-radius:26px;box-shadow:0 10px 28px rgba(0,0,0,.13);flex:none}
.hero p{margin:6px 0 0;color:var(--mute);font-size:1.12em}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 0}.chip{font-size:.8em;padding:3px 10px;border-radius:999px;border:1px solid var(--line);color:var(--mute);background:var(--card)}
.chip.ok{color:var(--ok);border-color:currentColor}.chip.wait{color:var(--wait);border-color:currentColor}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 22px;margin:14px 0}
.apps{display:grid;gap:14px;margin:26px 0}
.app{display:grid;grid-template-columns:88px 1fr;gap:18px;align-items:start;text-decoration:none;color:inherit;margin:0;transition:border-color .15s,transform .15s}
.app:hover{border-color:var(--brand);transform:translateY(-1px)}.app img{width:88px;height:88px;border-radius:21px;box-shadow:0 6px 18px rgba(0,0,0,.12)}
.app h2{margin:0;font-size:1.45em;color:var(--ink)}.app p{color:var(--mute);margin:6px 0 0}.app .more{color:var(--brand);font-weight:600;font-size:.95em;margin-top:10px;display:inline-block}
.app .chips{margin-top:8px}
.btns{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}
.btn{display:inline-block;padding:11px 22px;border-radius:999px;background:var(--brand);color:var(--brand-ink);text-decoration:none;font-weight:600;border:1.5px solid var(--brand)}
.btn:hover{filter:brightness(1.07)}.btn.alt{background:transparent;color:var(--brand)}
.price{display:grid;grid-template-columns:1fr auto;gap:6px 24px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px 24px;margin:22px 0}
.price .big{font-family:Georgia,serif;font-size:1.5em;line-height:1.25;margin:0}.price .note{grid-column:1/-1;margin:6px 0 0}
.features{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:12px 0 8px}.features .card{margin:0;padding:16px 18px}.features .card:last-child:nth-child(odd){grid-column:1/-1}.features p{margin:0;color:var(--mute);font-size:.96em}
.features .card.pic{display:grid;grid-template-columns:minmax(120px,38%) 1fr;gap:16px;align-items:start}.features .card.pic img{width:100%;height:auto;border-radius:14px;box-shadow:0 6px 18px rgba(0,0,0,.12);display:block}.features .card.pic h3{margin-top:2px}.features .card.pic.wide{display:block}.features .card.pic.wide img{margin-bottom:14px;border-radius:10px}
.steps{counter-reset:s;list-style:none;padding:0;display:grid;gap:10px;margin:12px 0}
.steps li{counter-increment:s;position:relative;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 18px 14px 58px;margin:0}
.steps li::before{content:counter(s);position:absolute;left:16px;top:13px;width:28px;height:28px;border-radius:50%;background:var(--brand);color:var(--brand-ink);font-weight:700;font-size:.9em;display:flex;align-items:center;justify-content:center}
.shots{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:22px 0}.shots img{width:100%;border-radius:18px;box-shadow:0 10px 28px rgba(0,0,0,.14);display:block}
.wide{width:100%;border-radius:14px;margin:18px 0;box-shadow:0 10px 28px rgba(0,0,0,.14);display:block}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:12px 0 18px}.grid3 figure{margin:0}.grid3 img{width:100%;border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.12);display:block}
.grid3 figcaption{font-size:.85em;color:var(--mute);text-align:center;margin-top:6px}
.notice{border-left:4px solid var(--wait)}
table.games{width:100%;border-collapse:collapse;font-size:.95em}table.games th,table.games td{text-align:left;padding:9px 6px;border-bottom:1px solid var(--line)}table.games tr:last-child td{border-bottom:0}table.games th{color:var(--mute);font-weight:600;font-size:.85em}
.note{color:var(--mute);font-size:.94em}
code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.9em;background:rgba(127,127,127,.13);padding:1px 5px;border-radius:5px}
footer.site{border-top:1px solid var(--line);margin-top:40px;color:var(--mute);font-size:.92em}
footer.site .in{max-width:880px;margin:0 auto;padding:24px 16px 36px;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:18px}
footer.site b{display:block;color:var(--ink);font-weight:600;margin-bottom:6px}footer.site a{color:var(--mute);display:block;margin:3px 0;text-decoration:none}footer.site a:hover{color:var(--brand);text-decoration:underline}
@media (max-width:700px){.features{grid-template-columns:1fr}.features .card.pic{grid-template-columns:112px 1fr;gap:14px}.features .card.pic.wide{display:block}.shots{grid-template-columns:repeat(2,1fr)}footer.site .in{grid-template-columns:repeat(2,1fr)}}
@media (max-width:560px){h1{font-size:2em}.hero{flex-direction:column;align-items:flex-start}.hero>img{width:96px;height:96px;border-radius:22px}
.app{grid-template-columns:64px 1fr;gap:14px}.app img{width:64px;height:64px;border-radius:16px}.grid3{grid-template-columns:1fr}.price{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.app{transition:none}.app:hover{transform:none}}`;

// A small crow, drawn for the wordmark (inherits the text color, so it follows light and dark).
const CROW = '<svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor"><path d="M4 21c3.5-.4 6.3-1.6 8.6-3.9 1.9-1.9 3.1-4.4 5.4-6.1 2-1.5 4.6-2 6.7-1.1l3.3-1.4-1.6 2.9c.6 1.4.6 3.1-.1 4.6-1.3 2.9-4.2 4.6-7.2 5.6l1.5 4.4h-1.7l-1.6-4c-1 .2-2 .3-3 .3l.6 3.7h-1.6l-.9-3.8C9.7 22.3 6.6 21.9 4 21z"/><circle cx="23.4" cy="11.6" r="1" fill="var(--bg)"/></svg>';

// Every app the owner makes gets a card on the home page, a page of its own here, a place in this menu and a footer column (CLAUDE.md).
const NAV = [['/journee/', 'Little Journee'], ['/vdex/', 'Vdex'], ['/tourbook/', 'Tourbook'], ['/budget/', 'Budgie Budget'], ['/game-server/', 'Easy Game Server']];
const page = (title, body, { desc = '', icon = '/journee/icon.png', here = '/', image = '' } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${desc ? `<meta name="description" content="${esc(desc)}">` : ''}<link rel="icon" href="${icon}">
<meta name="theme-color" content="#f6f2ec" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1e1b17" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="https://crowmade.app${here}"><meta property="og:type" content="website"><meta property="og:site_name" content="Crowmade">
<meta property="og:title" content="${esc(title)}">${desc ? `<meta property="og:description" content="${esc(desc)}">` : ''}<meta property="og:url" content="https://crowmade.app${here}">${image ? `<meta property="og:image" content="https://crowmade.app${image}">` : ''}
<style>${CSS}</style></head><body>
<header class="top"><div class="in"><a class="brand" href="/">${CROW}Crowmade</a><nav aria-label="Apps">${NAV.map(([h, n]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ''}>${n}</a>`).join('')}<a href="mailto:${SUPPORT}">Support</a></nav></div></header>
<main class="wrap">${body}
</main>
<footer class="site"><div class="in">
<div><b>Crowmade</b>Small, careful apps, made by one person.<a href="mailto:${SUPPORT}">${SUPPORT}</a></div>
<div><b>Little Journee</b><a href="/journee/">About</a><a href="/journee/privacy/">Privacy policy</a><a href="/journee/terms/">Terms of use</a></div>
<div><b>Vdex</b><a href="/vdex/">About</a><a href="${VDEX}">Open Vdex</a><a href="${VDEX}privacy.html">Privacy policy</a><a href="${VDEX}terms.html">Terms of service</a></div>
<div><b>Tourbook</b><a href="/tourbook/">About</a><a href="${TOURBOOK}">Open Tourbook</a><a href="${TOURBOOK}privacy.html">Privacy policy</a><a href="${TOURBOOK}terms.html">Terms of service</a></div>
<div><b>Budgie Budget</b><a href="/budget/">About</a><a href="${BUDGET}">Open Budgie Budget</a><a href="${BUDGET}privacy.html">Privacy policy</a><a href="${BUDGET}terms.html">Terms of use</a></div>
<div><b>Easy Game Server</b><a href="/game-server/">About</a></div>
</div></footer></body></html>
`;

const chips = list => `<div class="chips">${list.map(c => Array.isArray(c) ? `<span class="chip ${c[1]}">${c[0]}</span>` : `<span class="chip">${c}</span>`).join('')}</div>`;
const appCard = (href, icon, name, line, tags, more) => `<a class="card app" href="${href}"><img src="${icon}" alt=""><div><h2>${name}</h2>${chips(tags)}<p>${line}</p><span class="more">${more} →</span></div></a>`;
const feature = (title, text, img = '', alt = '', wide = false) => img
  ? `<div class="card pic${wide ? ' wide' : ''}"><img src="${img}" alt="${alt}" loading="lazy" width="${wide ? 1280 : 540}" height="${wide ? 860 : 1157}"><div><h3>${title}</h3><p>${text}</p></div></div>`
  : `<div class="card"><h3>${title}</h3><p>${text}</p></div>`;

const home = page('Crowmade', `
<h1>Crowmade</h1>
<p class="lead">Small, careful apps and tools, made by one person. No tracking and no ads, and what you make stays on your devices or in your own cloud.</p>
<div class="apps">
${appCard('/journee/', '/journee/icon.png', 'Little Journee', "Your child's days, logged by the whole family. Encrypted, in your own cloud.", [['Coming soon', 'wait'], 'iPhone', 'Android'], 'See Little Journee')}
${appCard('/vdex/', '/vdex/icon.png', 'Vdex', 'For people who film things for a living: shoots, crew and clients, kit, call sheets, stripboards, quotes and invoices.', [['Available now', 'ok'], 'iPhone', 'Android', 'Windows', 'Mac', 'Linux'], 'See Vdex')}
${appCard('/tourbook/', '/tourbook/icon.png', 'Tourbook', 'For music producers and bands: shows, studio sessions and rehearsals, songs and setlists, backline, day sheets, settlements and invoices.', [['Early access', 'wait'], 'iPhone', 'Android', 'Browser'], 'See Tourbook')}
${appCard('/budget/', '/budget/icon.png', 'Budgie Budget', 'A private household budget for US families: paychecks, bills, taxes, statement import, plans and the kids\' allowance. Your data stays on your device, or in your own Google Drive if you choose.', [['Available now', 'ok'], 'Free', 'Browser', 'iPhone', 'Android', 'Windows', 'Mac'], 'See Budgie Budget')}
${appCard('/game-server/', '/game-server/icon.png', 'Easy Game Server', 'Run game servers for your friends (Valheim, Minecraft, Terraria and more) on a spare Windows PC or Mac, and look after them with one app and no command line.', [['Available now', 'ok'], 'Windows', 'Mac'], 'See Easy Game Server')}
</div>
<p class="note" style="text-align:center;margin-top:22px">Made by one person. Questions, problems, or something that reads wrong in your language: <a href="mailto:${SUPPORT}">${SUPPORT}</a>.</p>`,
{ desc: 'Crowmade: small, careful apps. Little Journee, Vdex for videographers, Tourbook for music producers and bands, Budgie Budget, and Easy Game Server.', image: '/vdex/icon.png' });

const vdex = page('Vdex', `
<div class="hero"><img src="icon.png" alt=""><div><h1>Vdex</h1><p>The production deck for people who film things for a living.</p>${chips([['Available now', 'ok'], 'iPhone', 'Android', 'Windows', 'Mac', 'Linux'])}</div></div>
<p>Vdex is the app a freelance shooter opens before, during and after a job. It holds your bookings, your crew and clients, camera gear, the places you film and your insurance. On a shoot day it clocks your hours, fills in the call sheet and tells you when the sun sets. Afterwards it turns the booking into a quote and an invoice.</p>
<div class="btns"><a class="btn" href="${VDEX}">Open Vdex</a><a class="btn alt" href="${VDEX}download.html">Download for Windows, Mac or Linux</a></div>
<div class="price"><p class="big">Free for 30 days, then ${PRICE} US dollars once.</p><a class="btn" href="${VDEX}buy">Buy a licence</a>
<p class="note">Works on iPhone, Android and computers. The price is ${PRICE} US dollars once plus any tax where you live, for one person on up to 3 of their devices. With tax that is ${TAXED} (<a href="${VDEX}download.html#price">every country's price</a>). After the trial, Vdex stays open to read until there is a license. No subscription, and no account for your work: your information stays on your own device unless you choose to copy it somewhere.</p>
<p class="note">You are buying a license to use Vdex, not ownership of a copy. It can be canceled in the cases the <a href="${VDEX}terms.html#paid">terms</a> describe. At checkout you can pay in US dollars, or in your own currency at Stripe's exchange rate (2 to 4% more).</p></div>
<h2>What it does</h2>
<div class="features">
${feature('Bookings', 'A calendar of shoots by month, two weeks, week, three days or day, with golden hour and sundown shaded at the venue. Tap a shoot to see everything about it: the client (picked from your Contacts), the address, the crew and the kit you\'re taking. Paste a date or a whole schedule someone sent you and Vdex makes the bookings, or copy a booking\'s dates and times to send on. Your other calendars (Google, Outlook, iCloud or any calendar link) can show alongside, read-only, and any event in them can become a booking.', 'f/01-bookings.jpg', 'Vdex’s Bookings page on a phone: a month calendar with the shoots marked on their days, the next shoot coming up below it, and a bar of favorite pages along the bottom.')}
${feature('Contacts, equipment, venues and insurance', 'Your crew and your clients in one list of Contacts, each marked Crew, Client or both, with groups for crew teams and client companies (a person can be in several). Crew are sorted by 315 film and video roles, with an emergency contact for each if you add one; a client\'s billing address and tax number go on your quotes and invoices. Everything you own, with serial numbers and where each item is kept: bring it in from the list you already keep (CSV, Excel, pasted text or an asset register), and print gear lists to tick off as kit goes out and comes back. The places you film, with their rules and parking. And the dates your insurance policies run out.', 'f/02-crew-equipment-venues-insurance.jpg', 'Vdex’s Equipment page on a phone, under the section dial that also turns to Contacts and Field: the kit’s count and value, search by kit, serial or place, each item with where it is kept, and the bar of favorite pages along the bottom.')}
${feature('Search and favorites', 'One search at the top finds bookings, contacts, kit, quotes, invoices, call sheets and notes. Keep your own bar of favorites on every page (along the bottom on a phone, under the top bar on a computer): any page, a new booking or a section of Settings, one tap away.', 'f/03-search.jpg', 'Vdex’s search on a phone: “harbour” found in two bookings, a client company and three of its people on Contacts, a venue, a stripboard and a quote, each group with its count.')}
${feature('Pass it on by link or QR code', 'Send someone a booking, your contact card or an equipment list. They add it to their own Vdex, and a newer link updates it.', 'f/04-pass-it-on.jpg', 'Vdex’s Me page on a phone: a sample contact card with a QR code to scan, and buttons to share it as a contact file or a link.')}
${feature('The shoot-day clock', 'Tap Start work, Break and Stop work, and the hours are counted for you.', 'f/05-shoot-day-clock.jpg', 'The Hours box of a booking in Vdex on a phone: the clock running on a shoot day, with Stop work and Break, and the day’s breaks against the approved 30 minutes.')}
${feature('Call sheets and a crew link', 'The call sheet is already filled in from the booking: add the schedule, then email it or print it. Or send your cast and crew a link to the schedule, location and shot list, with no prices in it. The link offers to install Vdex first (one tap in Chrome or Edge, Add to Home Screen on an iPhone) and then opens the shoot in the app, or they can just view it in the browser.', 'f/06-call-sheets-crew-link.jpg', 'A call sheet in Vdex on a phone, filled in from the booking: call and wrap times, sunrise and sunset, the location’s access, parking and rules, and the day’s scenes.')}
${feature('Stripboard and color palettes', 'Pick the script and every scene becomes a color-coded strip with its cast and page count. Drag the strips into shooting days. Build a color palette on a color wheel and give its colors to the scenes, which then show beside each scene in the shot list and, if you choose, on the call sheet.', 'f/07-stripboard-colour-palettes.jpg', 'A stripboard in Vdex on a phone: scenes as color-coded strips with their page counts and cast, split into shooting days, each with its color palette as a band along the bottom.')}
${feature('Budget, quotes and invoices', 'A private budget for each shoot, a price list that starts from typical freelance rates where you work, and quotes and invoices with Pay buttons for the client.', 'f/08-budget-quotes-invoices.jpg', 'Vdex’s Money sheet on a phone: totals invoiced, overdue, quoted and paid, and each booking’s quote and invoice with its status.')}
${feature('Your business budget', 'What you\'ve actually been paid, with what\'s invoiced alongside. Costs with receipt photos, kept on your device only. Your own tax rate set aside from the profit (Vdex never works it out for you), and gear to save for, which goes into Equipment when you buy it. Regular and yearly costs, mileage, profit by month, your most and least profitable jobs, and a year in review with a spreadsheet for your accountant.', 'f/12-budget.jpg', 'Vdex’s Budget page on a phone: what clients paid this month, its costs, profit and the tax set aside at the user’s own rate, what is invoiced, overdue and quoted, and what is left over after saving for gear.')}
${feature('Field tools', 'A graph of the sun through the day with sunrise and sunset, plus golden hour, blue hour, solar noon and first and last light, each of which you can show or hide. A white balance reader, a noise meter and a range finder.', 'f/09-field-tools.jpg', 'Vdex’s Field tools on a phone: the sun’s path through the day with golden hour and blue hour marked, and the sun’s position now.')}
${feature('Timecode notes and a teleprompter', 'Shoot notes stamped with the camera\'s timecode, and a guide that walks you through the whole job on a practice log first. Bring in the script from Word, PDF or Final Draft to mark lines on, and run it on the teleprompter, which scrolls it for the talent and logs each take.', 'f/10-timecode-teleprompter.jpg', 'Timecode notes in Vdex on a phone: the camera’s running timecode, a box for the next note, and notes stamped with their timecode, beside the Script and Prompter tabs.')}
${feature('Lock, backup and sync', 'Lock it with a PIN, fingerprint or face. On a phone, press and hold anything for three seconds to delete it, with an "Are you sure?" first. With a license, connect your own Google Drive, or your own Nextcloud or another WebDAV server, to share your information between your phone and computer, with a daily backup. iCloud, Dropbox and OneDrive are on the way.', 'f/11-safe-and-in-sync.jpg', 'Vdex’s storage, sync and backups settings on a phone: connected to a Nextcloud storage and up to date, the last off-device copy made today, and buttons to export a backup, plain or encrypted.')}
</div>
<h2>Get started</h2>
<ol class="steps">
<li><b>Open Vdex</b> at <a href="${VDEX}">vdex.crowmade.app</a>, or download the desktop app from the <a href="${VDEX}download.html">download page</a>.</li>
<li><b>Put it on your home screen</b> so it works like a normal app, even with no signal. iPhone: Safari's Share button, then <i>Add to Home Screen</i>. Android and computers: open the menu <b>☰</b> at the top right and tap <i>Install Vdex</i>.</li>
<li><b>Open the menu ☰</b> and tap <i>Tutorial for this page</i> for a walkthrough of that page, box by box.</li>
</ol>
<p class="note">Something not right, or an idea? In Vdex, open <b>Settings</b> and tap <i>Report a problem or send feedback</i>.</p>
<p class="note"><a href="${VDEX}privacy.html">Privacy policy</a> · <a href="${VDEX}terms.html">Terms of service</a></p>`,
{ desc: 'Vdex: bookings, crew and clients, kit, venues, insurance, call sheets, stripboards, budgets, quotes and invoices for freelance videographers.', icon: '/vdex/icon.svg', here: '/vdex/', image: '/vdex/icon.png' });


const tourbook = page('Tourbook', `
<div class="hero"><img src="icon.png" alt=""><div><h1>Tourbook</h1><p>The booking deck for music producers and the bands they play in, manage or produce.</p>${chips([['Early access', 'wait'], 'iPhone', 'Android', 'Browser'])}</div></div>
<p>Tourbook keeps your shows, studio sessions and rehearsals in one calendar, with your acts, the people you work with, your backline, the venues and studios you play, and your songs and setlists. On the day it gives the band a day sheet, tunes the guitars, counts you in and times the set. Afterwards it settles the night, splits the money and makes the invoice.</p>
<div class="btns"><a class="btn" href="${TOURBOOK}">Open Tourbook</a></div>
<div class="price"><p class="big">Free to use while it's new.</p>
<p class="note">Tourbook is in early access: every part of it is free for now, with nothing to sign up for. Later, the Audiophile role (for going to shows and keeping track of the bands you like) stays free for good, for your own personal use. The working roles get 30 days free on each device, then a license of 20 US dollars once, plus any tax where you live, for one person on up to 3 of their devices. No subscription. A desktop app for Windows, Mac and Linux is on the way; until then, Tourbook installs from the browser on a phone or a computer.</p></div>
<h2>Made for the way you work</h2>
<p>The first time it opens, Tourbook asks who's using it: <b>Jack of Trades</b> for a bit of all of it, or <b>Producer, Manager, Band, Solo artist, Scout or Audiophile</b>. Each gets its own menu and pages, and you can change any time.</p>
<h2>What it does</h2>
<p class="note">Most tools wait under <b>⋯ More</b> or in a closed box on a booking, so each page stays simple until you need them.</p>
<div class="features">
${feature('Bookings', 'Shows, studio sessions and rehearsals on one calendar, by month, week or day. Open one for everything about it, with its files (the contract, the stage plan, the parking pass). Holds go 1st, 2nd or 3rd with a date to decide by, a booking can repeat every week, 2 weeks or month, and you can bring in dates from a Google, Apple or Outlook calendar. Tourbook warns you when a booking lands on a day someone can\'t play. Compare two or three offers side by side, turn your next dates into text for a post, and make a show poster to share or print.', 'f/01-bookings.jpg', 'Tourbook\'s Bookings page: a month calendar with shows, sessions and rehearsals marked, under the record-player deck with 🔍 search and the ☰ menu.')}
${feature('Acts and people', 'The bands and artists you work with, grouped by genre, with press kits and riders; band members, session players, crew, promoters and agents. Bring people in from your phone or a spreadsheet. Keep a list of stand-ins and the songs they know, when passports and visas run out, and each person\'s diet, allergies and emergency contact (never on a day sheet). Scouts keep acts on a scouting board.', 'f/02-acts-and-people.jpg', 'An act\'s page for Sable, with its next studio session, its members, and its songs and setlists.')}
${feature('Songs and setlists', 'Keys, tempos and lengths; change a song\'s key or pick a capo and see the chords to play; split sheets for the writers; setlists that add up to your slot. Fill the time left in a set, check its flow (slow runs, repeated keys, quick retunes), print a songbook, and see which songs everyone knows. Plan rehearsals and releases, follow an album from demo to mastered, list the songs played at past shows for a royalty claim, and tick where each song is registered.', 'f/03-songs-and-setlists.jpg', 'The Songs page, with each act\'s songs in its own folder and a tab for setlists.')}
${feature('Studio log', 'A take log for recording: add a take, mark the keepers, note what to fix. Mix notes at a time in the track ("at 1:23…") to tick off when fixed, and session recall with each source\'s mic, preamp and settings, and photos.', 'f/04-studio-log.jpg', 'The Studio log, with a vocal session at Echo Chamber Studios and its takes and keepers.')}
${feature('Backline', 'Instruments, amps, mics and cables with serial numbers, values and photos; stage packs for the gigs you do often. Log new strings and repairs and see what\'s due next, and print a theft report if something goes missing. A case list with weights against the airline limit, and a log of gear you lend or borrow.', 'f/05-backline.jpg', 'The Backline page, listing guitars, basses and amps with their owners, serial numbers, values and bookings.')}
${feature('Venues', 'Capacity, stage, PA, curfew, load-in and the house rules, on every show there, with a map.', 'f/06-venues.jpg', 'The Venues page, with rehearsal rooms, a studio, a festival and a hall, each with its rate or capacity and next booking.')}
${feature('Day sheets', 'Everything the band needs on the day, shared as a link, with no money on it.', 'f/07-day-sheets.jpg', 'A day sheet for a rehearsal, ready to share as a link, email to the band, print or save.')}
${feature('Money', 'What you\'ve earned and what\'s unpaid, deposits due, settlements, each person\'s share, and quotes and invoices in your own currency. Costs with receipt photos, a mileage log at your own rate, who\'s been paid after a show, profit by show and by tour, and a merch report of best sellers and what to reorder. Ticket sales, a manager\'s or agent\'s commission, invoices split into payments, a tip jar QR code, and a tax pack of the year for your accountant.', 'f/08-money.jpg', 'The Money page, with what was earned and booked ahead in 2026, deposits due and invoices.')}
${feature('Tours and travel', 'Group a run of shows into a tour, with its dates, days off, fees and estimated drive times between shows (straight-line estimates, not routes). A tour budget says whether its shows are over or under plan. Add vans, flights, trains and hotels to a booking and its day sheet, put everyone in a hotel room, and give each person a call sheet with their own call time. Keep track of the venues you\'ve pitched for a show and who to chase, and turn a show\'s deal into a plain-language agreement to print and sign.', 'f/13-tours.jpg', 'A tour for The Night Owls: five shows over seven days with the fees agreed, and the estimated distance, drive time and days off between shows.')}
${feature('On the night', 'Stage view shows your setlist one song at a time, large enough to read on stage, with a click at each song\'s own tempo or a silent flash, and lyrics that scroll in time. It says when the act last played the venue, keeps a wedding\'s requests, and gives the sunset time for outdoor venues. A load-out list to tick the gear back into the van, Door mode to tick guests in with one tap (plus-ones included), and a show report: what to fix comes back the next time you play there.', 'f/14-stage-view.jpg', 'Stage view: one song from the setlist in very large type with its key, tempo and length, the next song below, and the screen\'s edge flashing with the click.')}
${feature('Merch', 'Keep your merch stock and sell at shows: each sale comes off the stock, clothing is counted by size from S to XXL, and the night\'s sales go into the show\'s settlement. Producers and managers keep separate merch for each act.', 'f/11-merch.jpg', 'A show\'s Merch box: tap a size or Sell one as each sale is made, with the stock left under each button and the last sale ready to undo.')}
${feature('Tickets, a wish list and your year', 'Going to a show as an Audiophile? Add your ticket to the gig as a photo or a PDF, so it\'s there at the door. Keep a wish list of bands to see, and Tourbook shows when one is on your calendar. Gig buddies keeps who you went with and splits the ticket cost. At the end of the year, Your year in gigs puts it on one card to share as a picture.', 'f/12-tickets.jpg', 'An Audiophile\'s gig with a ticket added as a picture, buttons to take a photo or add a file, and a Who\'s coming? link.')}
${feature('Tools', 'A tuner, a metronome, tap tempo with delay times, a sound level meter and a set timer.', 'f/09-tools.jpg', 'The Tools page, with a sound meter, metronome, set timer, tempo finder and tuner.')}
${feature('Backup and sync', 'No account: your information stays on your own phone or computer. Connect your own Google Drive (free, for everyone) and Tourbook keeps your phone and computer the same, with a dated copy each day. Anything you delete waits 30 days in Recently deleted, on the device.', 'f/10-yours-and-in-sync.jpg', 'The Backups sheet, from the ☰ menu, to connect Google Drive, save a backup, or keep a copy in a file.')}
</div>
<h2>Get started</h2>
<ol class="steps">
<li><b>Open Tourbook</b> at <a href="${TOURBOOK}">tourbook.crowmade.app</a> on your phone or computer.</li>
<li><b>Put it on your home screen</b> so it opens like a normal app, even with no signal. iPhone: Safari's Share button, then <i>Add to Home Screen</i>. Android and computers: tap <i>Install</i> at the top of the page.</li>
<li><b>Pick your role</b>, then open the <b>☰</b> menu and tap <b>Tutorial for this page</b> for a walkthrough of it, box by box.</li>
</ol>
<p class="note">Tourbook is a sibling of <a href="/vdex/">Vdex</a>, the app for videographers. <a href="${TOURBOOK}privacy.html">Privacy policy</a> · <a href="${TOURBOOK}terms.html">Terms of service</a></p>`,
{ desc: 'Tourbook: shows, studio sessions, rehearsals and tours; acts, people, backline and venues; songs, setlists and split sheets; day sheets, settlements and invoices. For music producers and bands.', icon: '/tourbook/icon.svg', here: '/tourbook/', image: '/tourbook/icon.png' });


const budget = page('Budgie Budget', `
<div class="hero"><img src="icon.png" alt=""><div><h1>Budgie Budget</h1><p>A private household budget for US families.</p>${chips([['Available now', 'ok'], 'Free', 'Browser', 'iPhone', 'Android', 'Windows', 'Mac'])}</div></div>
<p>Budgie Budget (just <i>Budgie</i> on a phone) shows where a household's money goes: income and spending for the month, what's left over, and where you could save. Bring in your bank statements, plan for the things you want to buy, and save it to a file of your own, on your computer or in Google Drive so both of you share the same numbers.</p>
<div class="btns"><a class="btn" href="${BUDGET}">Open Budgie Budget</a><a class="btn alt" href="${BUDGET_DL}windows">Download for Windows</a><a class="btn alt" href="${BUDGET_DL}mac">Download for Mac</a></div>
<p class="note">Free. To look around, open it and tap <i>Try it with sample data first</i>: every screen fills with realistic examples.</p>
<h2>What it does</h2>
<div class="features">
${feature('Safe to spend', 'One number on Home for what\'s left this month after bills and savings, with how much that is per day.', 'f/01-safe-to-spend.jpg', 'Budgie Budget\'s Safe to spend card shows how much is left for the rest of the month, after bills, plans and business tax set aside.')}
${feature('Home', 'Income against spending for the month, money left over and your savings rate, a 12-month chart, spending by category, store, weekday and person, budget progress, and a needs, wants and saved split against the 50/30/20 rule. A five-minute weekly check-in keeps a streak.', 'f/02-home.jpg', 'The Home screen sums up the month: household income, spending, what\'s left over and a 12-month chart.')}
${feature('Bills', 'Repeating charges are found for you and matched to purchases. See them on a calendar and for the next 30 days, with reminders while the app is open and a calendar file to add to your own calendar.', 'f/03-bills.jpg', 'Bills shows every bill and payday on a calendar.')}
${feature('Spending and stores', 'Every purchase, filtered by month, category and person. Split a purchase, tag it, and link refunds to what they refund. <i>Find duplicates</i> catches purchases charged or imported twice, leaving bills and subscriptions alone. Change a store\'s category once and it\'s remembered.', 'f/04-spending-and-stores.jpg', 'Spending lists every purchase by category and store, with search and filters.')}
${feature('Where you could save', 'Estimated yearly savings from eating out, subscriptions, small purchases, online orders, fees and double charges, and a finder for unnecessary purchases that flags each one with the reason.', 'f/05-where-you-could-save.jpg', 'Where you could save, listing unnecessary purchases and repeat charges, each with its reason.')}
${feature('Paychecks', 'Upload a pay stub as a PDF, pasted text or a photo (read on your device; the photo is never uploaded) to see gross pay, each tax and deduction, and take-home, for every income in the household. A raise calculator, a 401(k) slider, a bonus estimator, an employer match tracker, paydays with extra-paycheck months, a fair split between partners, and an alert when a paycheck changes. Once a year it asks whether anything has changed.', 'f/06-paychecks.jpg', 'Paychecks reads a pay stub and shows gross pay, taxes, savings and take-home for each earner.')}
${feature('Taxes', 'Add your state, local tax, filing status and kids for an estimate of your federal bracket, state and local tax, and whether you\'re heading for a refund or a bill. A W-4 helper, standard deduction or itemizing, a refund planner, donation, child care and HSA trackers, a what-if-we-moved state comparison, and a year-end checklist with deadlines. An estimate, not tax advice.', 'f/07-taxes.jpg', 'Taxes estimates federal, state and local tax for where you live, with your bracket and likely refund.')}
${feature('Health plans and retirement', 'Compare health plans at open enrollment, and see where your retirement savings are heading.', 'f/08-health-plans-and-retirement.jpg', 'Retirement shows what saving at today\'s rate grows to, in today\'s dollars.')}
${feature('Kids', 'Allowances and chores for the children.', 'f/09-kids.jpg', 'Kids tracks allowance, chores and what each child has saved.')}
${feature('Plans', 'Save up for something by a date or a monthly amount, and set money aside for yearly and irregular costs like car insurance or the holidays. It checks each plan against what you usually have left over.', 'f/10-plans.jpg', 'Plans sets money aside each month for a future purchase until it\'s paid for.')}
${feature('Accounts, net worth and debt', 'Your accounts and your net worth over time, and a plan to pay off debts, highest interest first or smallest balance first.', 'f/11-accounts-net-worth-and-debt.jpg', 'Accounts follows balances, net worth over time and a plan to pay off debt.')}
${feature('Freelance business', 'Client income, business purchases (mark a store as always business), business miles, profit and a tax set-aside, with the four US quarterly estimated-tax dates and amounts, and a CSV for your accountant. Not tax advice.', 'f/12-freelance-business.jpg', 'Freelance business keeps business income, expenses, miles and tax set aside apart from the household.')}
${feature('Heads-ups and what-ifs', 'See when a bill or subscription now costs more, and when a category is ahead of pace or over budget. Try cuts, canceled subscriptions or extra income before you make them.', 'f/13-heads-ups-and-what-ifs.jpg', 'Heads-ups flag spending running ahead of pace, and what-ifs show the effect of a change before you make it.')}
${feature('Fun money and an emergency fund', 'A monthly allowance for each of you, and how many months of essentials your savings would cover.', 'f/14-fun-money-and-an-emergency-fund.jpg', 'Each person gets their own fun money each month, with a bar showing what\'s left.')}
${feature('Monthly recap and your settings', 'A recap of each month to save as a PDF. Switch off any of 16 reminders, pop-ups and Home cards you don\'t want.', 'f/15-monthly-recap-and-your-settings.jpg', 'A printable monthly recap, plus settings to switch off any reminder you don\'t want.')}
${feature('Year in review and receipts', 'Each new year compares with the last: Home shows last year in short, the same month last year and a heads-up when next month cost more last year, and budgets show last year\'s monthly average. Look back over the year, export spending by category or tag for taxes, and keep receipt photos with purchases. Quick add takes a pasted bank text or email, or one shared to the Android app.', 'f/16-year-in-review-and-receipts.jpg', 'Year in review condenses last year into one summary that the new year compares against.')}
${feature('Import, save and share', 'Bring in PDF statements and CSV downloads from the big US banks and cards (Chase, Bank of America, Wells Fargo, Citi, Capital One, American Express, Discover, Apple Card and more), most credit unions\' CSVs, and OFX or QFX files from any bank; bring in a whole year of statements at once, and it shows each file\'s bank and month, flags missing months and adds a purchase only once. Save your budget to a file on your computer, or to one file in a Google Drive folder that both of you link; your edits are merged. An optional password encrypts the file and its backups.', 'f/17-import-save-and-share.jpg', 'Import statements from major US banks, save to a file on your device, or share through Google Drive.')}
</div>
<h2>Get started</h2>
<ol class="steps">
<li><b>Open Budgie Budget</b> at <a href="${BUDGET}">budgie.crowmade.app</a> in any browser. On iPhone, add it to your Home Screen from Safari's Share menu; on Android, install it as an app from Chrome.</li>
<li><b>Or download the desktop app</b> for <a href="${BUDGET_DL}windows">Windows</a> or <a href="${BUDGET_DL}mac">Mac</a>. The installers aren't code-signed yet: on Windows, at "Windows protected your PC", click <b>More info → Run anyway</b>; on a Mac, the first time, open <b>System Settings → Privacy &amp; Security</b> and click <b>Open Anyway</b>. The desktop app keeps its own data, separate from the browser; link the same Drive file to share.</li>
<li><b>Import a statement</b>, or tap <i>Try it with sample data first</i> to look around.</li>
</ol>
<h2 id="privacy">Privacy</h2>
<div class="card"><ul style="margin:0;padding-left:1.2em">
<li>No server, no account, and no analytics or trackers. The developer never receives any of your data.</li>
<li>Your budget, including any receipt photos and pay stubs, stays in the browser or app on each device, and in the file you choose: on your computer or in your own Google Drive. Add a password and the file and its backups are encrypted.</li>
<li>The first time you pick a pay stub photo, the app downloads its photo reader (about 7 MB) from budgie.crowmade.app; the photo itself never leaves your device.</li>
<li>The web page blocks all outside connections, and the desktop app blocks all network requests. The one exception: the Windows app checks for updates and downloads only update files, sending no budget data. The Mac app doesn't update itself.</li>
</ul></div>
<p class="note"><a href="${BUDGET}privacy.html">Privacy policy</a> · <a href="${BUDGET}terms.html">Terms of use</a> · Questions: <a href="mailto:${SUPPORT}">${SUPPORT}</a>.</p>`,
{ desc: 'Budgie Budget: a private household budget for US families, with paychecks, bills, taxes, statement import, plans and the kids\' allowance. Free, in the browser, on iPhone, Android, Windows and Mac.', icon: '/budget/icon.svg', here: '/budget/', image: '/budget/icon.png' });

const gameServer = page('Easy Game Server', `
<div class="hero"><img src="icon.png" alt=""><div><h1>Easy Game Server</h1><p>Game servers for your friends on a spare PC or Mac. One button starts each game, and nobody touches a command line.</p>${chips([['Available now', 'ok'], 'Free', 'Windows', 'Mac'])}</div></div>
<div class="btns"><a class="btn" href="${VES_DL}ValheimEasyServer-windows.zip">Download for Windows</a><a class="btn" href="${VES_DL}ValheimEasyServer-mac.zip">Download for Mac</a><a class="btn alt" href="${VES}#readme">Read the full guide</a></div>
<p class="note">Free. The download is <a href="${VES}/releases/latest">the newest release</a>, and after that the app keeps itself up to date. It used to be called Valheim Easy Server, so the downloads keep that name, and an older copy updates itself and keeps its worlds and settings.</p>
<figure style="margin:18px 0"><img class="wide" style="margin:0" src="shot-home.jpg" alt="Valheim's home page in the control panel"><figcaption class="note" style="text-align:center;margin-top:6px">Valheim's home page, with every game listed in the sidebar.</figcaption></figure>
<h2>Games</h2>
<p>Several games can run at the same time, each with its own server, which the app downloads and sets up for you. Valheim has been running for a long time; the others are new and marked <b>Preview</b> in the app while they're tried out on real servers.</p>
<div class="card" style="padding:6px 18px"><table class="games"><thead><tr><th>Game</th><th>Runs on</th><th>Status</th></tr></thead><tbody><tr><td>Valheim</td><td>Windows and Mac</td><td>Tried and tested</td></tr><tr><td>Minecraft: Java Edition</td><td>Windows and Mac</td><td>Preview</td></tr><tr><td>Terraria</td><td>Windows and Mac</td><td>Preview</td></tr><tr><td>Necesse</td><td>Windows and Mac</td><td>Preview</td></tr><tr><td>Vintage Story</td><td>Windows</td><td>Preview</td></tr><tr><td>Project Zomboid</td><td>Windows</td><td>Preview</td></tr><tr><td>Enshrouded</td><td>Windows</td><td>Preview</td></tr><tr><td>Core Keeper</td><td>Windows</td><td>Preview</td></tr><tr><td>Palworld</td><td>Windows</td><td>Preview</td></tr><tr><td>Satisfactory</td><td>Windows</td><td>Preview</td></tr><tr><td>Windrose</td><td>Windows</td><td>Preview</td></tr></tbody></table></div>
<h2>What it does</h2>
<div class="features">
${feature('Start and stop each game with one button', 'Stopping always saves the world first, the way each game\'s own server wants to be stopped.', 'f/01-one-button.jpg', 'A game\'s Home page showing it online, with one Restart button, one Stop server button and the join code for friends.', true)}
${feature('Several games at once', 'Each game picks its own ports, and the app checks there\'s enough memory before a game starts. The Overview shows every game, who\'s on and how much memory each uses.', 'f/02-several-games.jpg', 'The Overview page with four games\' cards, each showing whether it is online, who is playing and a Start or Stop button.', true)}
${feature('Friends outside your home', 'The app opens the ports a game needs on your router by itself where the router allows it, and checks friends can reach it. If it can\'t, it shows the steps with your address filled in.', 'f/03-friends-outside-home.jpg', 'The Router ports card, where the app has opened each running game\'s ports on the router so friends outside the home can join.', true)}
${feature('Stops itself when nobody\'s on', 'A game nobody has played for an hour stops by itself; each game can change that time or turn it off.', 'f/04-stops-itself.jpg', 'A game\'s Settings page with &quot;Stop the server when nobody is playing&quot; switched on, saving the world first, and &quot;Restart the server if it crashes&quot; on.', true)}
${feature('Discord', 'Each game can post when it\'s online, when it stops and who died the most each day (with a silly line about a player at the end, which a switch keeps family-friendly), and friends can start a game from Discord with that game\'s own command. One more command, <code>/cmnd</code>, works in any game\'s channel and is about the computer itself: <code>/cmnd wake</code> wakes the computer and starts the game played last; <code>/cmnd sleep</code> puts it to sleep, but not while anyone is playing, and says in Discord whether it went to sleep or why not.', 'f/05-discord.jpg', 'The Discord page, where each game posts in its own channel or the main one, with a link for a test message.', true)}
${feature('Players, stats and backups', 'Each game has its own players list, stats, worlds, backups and log.', 'f/06-players-stats-backups.jpg', 'A game\'s Players page showing who is playing now, records such as who arrives first, and everyone who has played.', true)}
${feature('Sleep and wake', 'The computer only sleeps when nobody is playing and nothing is downloading or backing up. Wake-on-LAN, Discord or the power button brings it back.', 'f/07-sleep-and-wake.jpg', 'The Sleep and waking page: sleep when nobody plays, start the games again after waking, and the Wake-on-LAN address.', true)}
${feature('Valheim extras', 'Crossplay join codes with no router setup, worlds you can drop in, mods per world with a single mods code for friends, a tutorial and player records.', 'f/08-valheim-extras.jpg', 'Valheim\'s Mods page, where each world is played with its own mods and players get instructions for installing them.', true)}
${feature('Looks after itself', 'Updates each game\'s server before it starts, restarts a game after a crash, and keeps the app itself up to date without disconnecting anyone, backing up a running game\'s world first. The Discord token and keys are kept in the Mac\'s Keychain or encrypted for your Windows account.', 'f/09-looks-after-itself.jpg', 'App settings with the app updating itself, starting when the computer starts, and opening router ports by itself.', true)}
</div>
<h2>Get started</h2>
<ol class="steps">
<li>Download and unzip <b>ValheimEasyServer-windows.zip</b> (or <b>-mac.zip</b>).</li>
<li>Put it in a folder such as <code>C:\\Game Server</code> and double-click it. The app isn't code-signed yet, so Windows may say "Windows protected your PC": click <b>More info → Run anyway</b>. On a Mac, drag it into Applications, then right-click it and choose <b>Open</b> (on macOS 15 and newer: <b>System Settings → Privacy &amp; Security → Open Anyway</b>). After installing, and again after each update, macOS asks whether the app may accept incoming network connections: click <b>Allow</b>, or the Mac blocks <code>/cmnd sleep</code> and Discord's wake signals.</li>
<li>Click <b>+ Add a game</b> and pick one. The app installs its server, then asks for a server name, a password and a world. Click <b>Start</b>; when it says <b>Online</b>, friends can join.</li>
</ol>
<p class="note">Works on Windows, and on macOS 12 Monterey or newer (Intel or Apple silicon); some games need Windows, as the table shows. The control panel only answers on the server computer itself, so there's nothing for strangers to reach. The games are trademarks of their makers; this is an independent tool.</p>`,
{ desc: 'Easy Game Server: run game servers for your friends (Valheim, Minecraft, Terraria and more) on a spare Windows PC or Mac, with a simple control panel.', icon: '/game-server/icon.png', here: '/game-server/', image: '/game-server/icon.png' });

// The old copy of Vdex's privacy policy lived at /vdex/privacy/; Vdex's own site has the current one.
const redirects = `/valheim/ /game-server/ 301
/budgie/ /budget/ 301
/budgie /budget/ 301
/valheim /game-server/ 301
/vdex/privacy/ ${VDEX}privacy.html 301
/vdex/privacy ${VDEX}privacy.html 301
`;

fs.writeFileSync(path.join(out, 'index.html'), home);
fs.writeFileSync(path.join(out, 'vdex', 'index.html'), vdex);
fs.writeFileSync(path.join(out, 'tourbook', 'index.html'), tourbook);
fs.mkdirSync(path.join(out, 'budget'), { recursive: true });
fs.writeFileSync(path.join(out, 'budget', 'index.html'), budget);
fs.mkdirSync(path.join(out, 'game-server'), { recursive: true });
fs.writeFileSync(path.join(out, 'game-server', 'index.html'), gameServer);
fs.rmSync(path.join(out, 'valheim', 'index.html'), { force: true }); // /valheim/ now forwards to /game-server/ (_redirects); its old images stay for links elsewhere
fs.writeFileSync(path.join(out, '_redirects'), redirects);
console.log('crowmade/ written: /, /vdex/, /tourbook/, /budget/, /game-server/, _redirects');
