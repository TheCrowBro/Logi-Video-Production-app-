// POST /ical (cloudflare/ical.mjs), bundled with the Worker as Wrangler does and run in Cloudflare's own runtime
// (workerd, through Miniflare), with the calendar services faked: the fetch Vdex's server makes for the website's and
// the Android app's page. Only Vdex's own page, only POST, only https to the listed calendar services (whole names:
// look-alikes, an address with a user name, a port, an IP address, http are refused), redirects only to another
// listed https address and three at most, no cookie or credentials passed on, at most 5 MB, only a calendar, never
// kept by a cache, nothing logged, and 30 asks a minute per connection. Needs `npm ci --prefix cloudflare` (CI does it).
const fs = require('fs');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');
const NM = path.join(REPO, 'cloudflare/node_modules');

(async () => {
  if (!fs.existsSync(path.join(NM, 'miniflare'))) { console.log('FAIL the Worker spec needs Wrangler\'s runtime — run: npm ci --prefix cloudflare'); process.exit(1); }
  const esbuild = require(path.join(NM, 'esbuild'));
  const { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  let mf;
  try {
    const out = await esbuild.build({ entryPoints: [path.join(ROOT, 'cloudflare/worker.mjs')], bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent' });
    const script = out.outputFiles[0].text;
    const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Work\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20270112T100000Z\r\nSUMMARY:Call\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const calls = [];
    let hang = false;
    const outbound = async request => {
      const u = new URL(request.url);
      calls.push({ url: u.href, method: request.method, headers: Object.fromEntries(request.headers) });
      if (hang) return new Promise(() => {});
      const p = u.pathname.toLowerCase();
      if (p.endsWith('/basic.ics') || p.endsWith('/calendar.ics')) return new Response(ICS, { headers: { 'Content-Type': 'text/calendar', 'Set-Cookie': 'NID=1; Secure' } });
      if (p.endsWith('/bom.ics')) return new Response('﻿' + ICS);
      if (p.endsWith('/to-google')) return new Response(null, { status: 302, headers: { Location: 'https://calendar.google.com/calendar/ical/x/private-y/basic.ics' } });
      if (p.endsWith('/to-evil')) return new Response(null, { status: 302, headers: { Location: 'https://evil.example/basic.ics' } });
      if (p.endsWith('/to-http')) return new Response(null, { status: 301, headers: { Location: 'http://calendar.google.com/calendar/ical/x/basic.ics' } });
      if (p.endsWith('/to-ip')) return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data' } });
      if (/\/loop\d*$/.test(p)) { const n = Number(p.match(/(\d*)$/)[1] || 0); return new Response(null, { status: 302, headers: { Location: `/calendar/ical/loop${n + 1}` } }); }
      if (p.endsWith('/html')) return new Response('<!doctype html><title>Sign in</title>', { headers: { 'Content-Type': 'text/html' } });
      if (p.endsWith('/gone')) return new Response('no', { status: 404 });
      if (p.endsWith('/private')) return new Response('no', { status: 403 });
      if (p.endsWith('/broken')) return new Response('oops', { status: 500 });
      if (p.endsWith('/huge')) { const chunk = new Uint8Array(1024 * 1024).fill(65); let n = 0; return new Response(new ReadableStream({ pull(c) { if (n++ < 7) c.enqueue(n === 1 ? new TextEncoder().encode('BEGIN:VCALENDAR\r\n') : chunk); else c.close(); } })); }
      if (p.endsWith('/drip')) return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('BEGIN:VCALENDAR\r\n')); } })); // headers at once, then the rest never comes
      if (p.endsWith('/to-slashes')) return new Response(null, { status: 302, headers: { Location: '//evil.example/basic.ics' } });
      if (p.endsWith('/declared-huge')) return new Response(ICS, { headers: { 'Content-Length': String(50 * 1024 * 1024) } });
      return new Response('not here', { status: 404 });
    };
    const logs = [];
    mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script, compatibilityDate: '2026-10-01', kvNamespaces: ['LICENCES'], bindings: {}, outboundService: outbound,
      serviceBindings: { ASSETS: req => new Response('static file ' + new URL(req.url).pathname) }, handleRuntimeStdio: (o, e) => { o.on('data', d => logs.push(String(d))); e.on('data', d => logs.push(String(d))); } }));
    const SITE = 'https://vdex.crowmade.app';
    let ip = 1;
    const ask = async (url, { origin = SITE, site = 'same-origin', method = 'POST', body, headers = {}, from } = {}) => {
      const h = { 'Content-Type': 'application/json', 'CF-Connecting-IP': from || `203.0.113.${(ip++ % 250) + 1}`, ...headers };
      if (origin) h.Origin = origin; if (site) h['Sec-Fetch-Site'] = site;
      const r = await mf.dispatchFetch(SITE + '/ical', { method, headers: h, body: method === 'GET' || method === 'HEAD' ? undefined : body !== undefined ? body : JSON.stringify({ url }), redirect: 'manual' });
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a calendar */ }
      return { status: r.status, text, json, error: json && json.error, type: r.headers.get('content-type') || '', cache: r.headers.get('cache-control') || '', acao: r.headers.get('access-control-allow-origin') };
    };
    const G = 'https://calendar.google.com/calendar/ical/abc%40group.calendar.google.com/private-0123456789abcdef/basic.ics';

    /* ---------------------------- a calendar, for Vdex's page ---------------------------- */
    const good = await ask(G);
    ok('a Google secret address: the calendar comes back as it is', good.status === 200 && good.text === ICS && /^text\/calendar/.test(good.type), `${good.status} ${good.text.slice(0, 40)}`);
    ok('…never kept by a cache (Cache-Control: no-store), and no CORS header (only Vdex’s own page may read it)', /no-store/.test(good.cache) && good.acao === null, good.cache);
    const sent = calls[calls.length - 1];
    ok('…fetched once, with GET, at that address', sent && sent.method === 'GET' && sent.url === G);
    ok('webcal:// is read as https://', (await ask(G.replace('https://', 'webcal://'))).status === 200 && calls[calls.length - 1].url === G);
    ok('a byte-order mark is dropped and it still counts as a calendar', (await ask(G.replace('basic.ics', 'bom.ics'))).text === ICS);
    for (const [name, url] of [['Outlook (office365)', 'https://outlook.office365.com/owa/calendar/abc@example.com/def/calendar.ics'], ['Outlook.com', 'https://outlook.live.com/owa/calendar/00000000-0000/abc/cid-1/calendar.ics'], ['Outlook (office.com)', 'https://outlook.office.com/owa/calendar/x/y/calendar.ics'],
      ['iCloud (p57-caldav)', 'https://p57-caldav.icloud.com/published/2/abc/calendar.ics'], ['iCloud (p01-calendars)', 'https://p01-calendars.icloud.com/published/2/abc/calendar.ics'], ['Yahoo', 'https://export.calendar.yahoo.com/ical/x/calendar.ics'],
      ['Fastmail', 'https://user.fm/calendar/v1-abc/Calendar.ics'], ['Proton', 'https://calendar.proton.me/api/calendar/v1/url/abc/calendar.ics'], ['Google’s old address', 'https://www.google.com/calendar/ical/x/public/basic.ics'], ['in capitals', G.replace('calendar.google.com', 'CALENDAR.Google.COM')]]) {
      const r = await ask(url);
      ok(`a listed service: ${name}`, r.status === 200, `${r.status} ${r.error || ''}`);
    }

    /* ---------------------------- only listed services, whole names ---------------------------- */
    const n0 = calls.length;
    const refused = [
      ['a name that only starts like Google’s', 'https://calendar.google.com.evil.example/calendar/ical/x/basic.ics'],
      ['a name that only ends like Google’s', 'https://evilcalendar.google.com.example/calendar/ical/x/basic.ics'],
      ['Google’s name in the path of another site', 'https://evil.example/calendar.google.com/calendar/ical/x/basic.ics'],
      ['Google’s name as the user name (userinfo@)', 'https://calendar.google.com@evil.example/calendar/ical/x/basic.ics'],
      ['a user name and password on a listed host', 'https://me:pw@calendar.google.com/calendar/ical/x/basic.ics'],
      ['Google’s name after # (the host is another)', 'https://evil.example/#calendar.google.com'],
      ['a port, even on a listed host', 'https://calendar.google.com:8443/calendar/ical/x/basic.ics'],
      ['a listed host with a trailing dot', 'https://calendar.google.com./calendar/ical/x/basic.ics'],
      ['Google, outside its calendar files', 'https://calendar.google.com/calendar/u/0/r'],
      ['www.google.com, outside its calendar files', 'https://www.google.com/search?q=x'],
      ['an iCloud look-alike (xp01-caldav)', 'https://xp01-caldav.icloud.com/published/x'],
      ['an iCloud name under another domain', 'https://p01-caldav.icloud.com.evil.example/x.ics'],
      ['a lone icloud.com', 'https://icloud.com/x.ics'],
      ['another subdomain of a listed service', 'https://evil.calendar.proton.me/x.ics'],
      ['IPv4 loopback', 'https://127.0.0.1/basic.ics'],
      ['the cloud metadata address', 'https://169.254.169.254/latest/meta-data/'],
      ['an IP written in hex', 'https://0x7f000001/basic.ics'],
      ['an IP written as one number', 'https://2130706433/basic.ics'],
      ['IPv6 loopback', 'https://[::1]/basic.ics'],
      ['localhost', 'https://localhost/basic.ics'],
      ['any other site', 'https://example.com/calendar.ics'],
    ];
    for (const [name, url] of refused) { const r = await ask(url); ok(`refused: ${name}`, r.status === 400 && r.error === 'host', `${r.status} ${r.error}`); }
    ok('…and none of them was fetched', calls.length === n0, String(calls.length - n0));
    const http = await ask('http://calendar.google.com/calendar/ical/x/basic.ics'), ftp = await ask('ftp://calendar.google.com/x.ics'), js = await ask('javascript:alert(1)'), file = await ask('file:///etc/passwd'), data = await ask('data:text/calendar,BEGIN:VCALENDAR');
    ok('http, ftp, javascript:, file: and data: addresses are refused (not-https)', [http, ftp, js, file, data].every(r => r.status === 400 && r.error === 'not-https'), [http, ftp, js, file, data].map(r => r.error).join(','));
    const junk = await ask('not a link'), noUrl = await ask(null, { body: '{}' }), notJson = await ask(null, { body: 'url=x' }), big = await ask(null, { body: JSON.stringify({ url: G + '?' + 'x'.repeat(5000) }) });
    ok('no link, not a link, not JSON, or a body over 4 KB: refused', [junk, noUrl, notJson, big].every(r => r.status === 400 && ['bad-url'].includes(r.error)), [junk, noUrl, notJson, big].map(r => r.status + r.error).join(','));
    ok('…and nothing was fetched for them', calls.length === n0);
    const n0b = calls.length, flood = await ask(null, { body: JSON.stringify({ url: G, pad: 'x'.repeat(2 * 1024 * 1024) }) });
    ok('a body of megabytes is refused without being read whole, and nothing is fetched', flood.status === 400 && flood.error === 'bad-url' && calls.length === n0b && /reader\.read\(\)[\s\S]*4096|4096[\s\S]*getReader/.test(fs.readFileSync(path.join(ROOT, 'cloudflare/ical.mjs'), 'utf8').split('export async function handleIcal')[1].split('const first =')[0]), `${flood.status} ${flood.error}`);
    // (the runtime closes the connection it dropped the rest of that body on, now and then only once the next ask is on it:
    // this one finds that out, so that no check does)
    await ask('not a link').catch(() => {});

    /* ---------------------------- only Vdex's own page ---------------------------- */
    const n1 = calls.length;
    const other = await ask(G, { origin: 'https://evil.example', site: 'cross-site' }), lookalike = await ask(G, { origin: 'https://vdex.crowmade.app.evil.example', site: null }), noOrigin = await ask(G, { origin: null, site: 'cross-site' }), bare = await ask(G, { origin: null, site: null }), nullOrigin = await ask(G, { origin: 'null', site: null }), crossSite = await ask(G, { site: 'cross-site' });
    ok('another site’s page (its Origin), a look-alike Origin, Origin: null, or no Origin and no Sec-Fetch-Site: 403', [other, lookalike, noOrigin, bare, nullOrigin, crossSite].every(r => r.status === 403 && r.error === 'origin'), [other, lookalike, noOrigin, bare, nullOrigin, crossSite].map(r => r.status).join(','));
    ok('…and nothing was fetched for them', calls.length === n1);
    ok('no Origin but Sec-Fetch-Site: same-origin (a browser sets it, a page cannot) is Vdex’s page', (await ask(G, { origin: null })).status === 200);
    const get = await ask(G, { method: 'GET' }), opt = await ask(G, { method: 'OPTIONS' }), put = await ask(G, { method: 'PUT' });
    ok('GET, OPTIONS and PUT are refused (405): the link never rides in an address', [get, opt, put].every(r => r.status === 405), [get, opt, put].map(r => r.status).join(','));
    const n2 = calls.length;
    await ask(G, { headers: { Cookie: 'session=secret', Authorization: 'Bearer secret', 'X-Forwarded-For': '10.0.0.1', Referer: SITE + '/' } });
    const passed = calls.slice(n2)[0] || { headers: {} };
    ok('no cookie, credentials or header of the asker’s is passed on', !passed.headers.cookie && !passed.headers.authorization && !passed.headers.referer && !/secret/.test(JSON.stringify(passed.headers)), JSON.stringify(passed.headers));

    /* ---------------------------- redirects ---------------------------- */
    const toG = await ask('https://outlook.office365.com/owa/to-google');
    ok('a redirect to another listed https address is followed', toG.status === 200 && toG.text === ICS);
    const toEvil = await ask('https://outlook.office365.com/owa/to-evil'), toHttp = await ask('https://outlook.office365.com/owa/to-http'), toIp = await ask('https://outlook.office365.com/owa/to-ip');
    ok('a redirect to an unlisted site, to http or to an IP address is not followed', [toEvil, toHttp, toIp].every(r => r.status === 502 && r.error === 'redirect-host') && !calls.some(c => /evil\.example|169\.254|^http:/.test(c.url)), [toEvil, toHttp, toIp].map(r => r.error).join(','));
    const slashes = await ask('https://outlook.office365.com/owa/to-slashes');
    ok('a redirect to //another-site (no scheme) is not followed', slashes.status === 502 && slashes.error === 'redirect-host' && !calls.some(c => /evil\.example/.test(c.url)), `${slashes.status} ${slashes.error}`);
    const n3 = calls.length, loop = await ask('https://calendar.google.com/calendar/ical/loop');
    ok('at most three redirects (four fetches), then it stops', loop.status === 502 && loop.error === 'redirect' && calls.length - n3 === 4, `${loop.status} ${loop.error} ${calls.length - n3}`);

    /* ---------------------------- what comes back ---------------------------- */
    const html = await ask('https://calendar.google.com/calendar/ical/x/html');
    ok('a page that is not a calendar (a sign-in page) is refused: not-ical', html.status === 422 && html.error === 'not-ical' && !/Sign in/.test(html.text));
    const huge = await ask('https://calendar.google.com/calendar/ical/x/huge'), said = await ask('https://calendar.google.com/calendar/ical/x/declared-huge');
    ok('over 5 MB, as it arrives or as declared: too-big, and none of it is passed on', huge.status === 413 && huge.error === 'too-big' && said.status === 413 && huge.text.length < 200, `${huge.status} ${said.status}`);
    const gone = await ask('https://calendar.google.com/calendar/ical/x/gone'), priv = await ask('https://calendar.google.com/calendar/ical/x/private'), broken = await ask('https://calendar.google.com/calendar/ical/x/broken');
    ok('404 is not-found, 403 is refused, 500 is upstream: each a word the page explains', gone.error === 'not-found' && gone.status === 404 && priv.error === 'refused' && priv.status === 403 && broken.error === 'upstream' && broken.status === 502);
    ok('an error answer never repeats the link', [gone, priv, broken, huge, html, toEvil].every(r => !/calendar\.google|office365|private/.test(r.text) && /no-store/.test(r.cache)));

    /* ---------------------------- one connection, many asks ---------------------------- */
    // (the count starts again with each minute of the clock: all 31 are asked within one)
    const left = 60e3 - Date.now() % 60e3; if (left < 15e3) await new Promise(r => setTimeout(r, left + 20));
    const me = '198.51.100.7';
    const many = []; for (let k = 0; k < 31; k++) many.push((await ask(G, { from: me })).status);
    ok('30 asks a minute from one connection, then busy (429)', many.slice(0, 30).every(s => s === 200) && many[30] === 429, many.join(','));
    ok('…another connection is not held up', (await ask(G, { from: '198.51.100.8' })).status === 200);

    /* ---------------------------- slow, and quiet ---------------------------- */
    // (both at once, each timed by itself: the second is asked once the first has reached the calendar and hangs)
    const timed = async url => { const t = Date.now(), r = await ask(url); return { ...r, ms: Date.now() - t }; };
    const n4 = calls.length; hang = true; let back = false; const slowAsk = timed(G).finally(() => { back = true; }); while (calls.length === n4 && !back) await new Promise(r => setTimeout(r, 5)); hang = false;
    const [slow, drip] = await Promise.all([slowAsk, timed('https://calendar.google.com/calendar/ical/x/drip')]);
    ok('a calendar that does not answer in 10 seconds: timeout', slow.status === 504 && slow.error === 'timeout' && slow.ms < 14e3, `${slow.status} ${slow.error} ${slow.ms} ms`);
    ok('…nor one that answers at once and then never finishes its file (the 10 seconds cover the reading too)', drip.status === 504 && drip.error === 'timeout' && drip.ms < 14e3, `${drip.status} ${drip.error} ${drip.ms} ms`);
    const src = fs.readFileSync(path.join(ROOT, 'cloudflare/ical.mjs'), 'utf8'), worker = fs.readFileSync(path.join(ROOT, 'cloudflare/worker.mjs'), 'utf8');
    ok('nothing is logged: no console in cloudflare/ical.mjs, and /ical is answered before the Worker’s error log', !/console\./.test(src) && worker.indexOf("if (p === '/ical') return handleIcal(") > 0 && worker.indexOf("if (p === '/ical') return handleIcal(") < worker.indexOf('try {\n      if (p === \'/buy\')'));
    ok('…and the runtime printed no link while doing all this', !logs.some(l => /calendar\.google|office365|icloud|private-0123/.test(l)), logs.join('').slice(0, 200));
    ok('…and it keeps nothing: no storage is touched (no KV, no cache API), and its fetches skip Cloudflare’s cache (cache: no-store)', !/env\.|caches\./.test(src) && /fetch\(url, \{[^}]*cache: 'no-store'/.test(src));
    const wr = JSON.parse(fs.readFileSync(path.join(ROOT, 'cloudflare/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    ok('the Worker runs for /ical (Wrangler’s run_worker_first), and no tracing records its fetches', wr.assets.run_worker_first.includes('/ical') && wr.observability && wr.observability.traces && wr.observability.traces.enabled === false);
    const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok('the offline copy leaves /ical to the server (never cached)', /WORKER_ROUTES = \[[^\]]*'\/ical'/.test(swText));
    ok('any other address is still the static website', (await (await mf.dispatchFetch(SITE + '/index.html')).text()) === 'static file /index.html');
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    if (mf) await mf.dispose().catch(() => {});
  }
})();
