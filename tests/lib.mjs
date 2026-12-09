// Shared bits for the browser specs: a static server serving a scratch copy of the app (specs may rewrite files
// to simulate a new deploy), a browser, and a tiny assertion that prints PASS / FAIL lines the runner counts.
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { createReadStream, statSync, mkdtempSync, cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const codes = createRequire(import.meta.url)('../desktop/licence-codes.js');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.md': 'text/markdown', '.txt': 'text/plain' };
export function scratchCopy(repoRoot) {
  const dir = mkdtempSync(join(tmpdir(), 'vdex-test-'));
  // Packages are left out at every level (cloudflare/node_modules alone is 200 MB; nothing the specs serve or bundle needs them).
  for (const n of readdirSync(repoRoot)) if (!['node_modules', 'dist', '.git', 'tests', '.github'].includes(n)) cpSync(join(repoRoot, n), join(dir, n), { recursive: true, filter: src => !/(^|[\\/])node_modules$/.test(src) });
  return dir;
}
// Licences are on unless the licence server sends a note, signed with a key whose public half is built into the page
// (KEYS in js/licence-web.js), saying they are off. The browser specs run with them off, as before the owner switched
// them on: each run makes a key of its own, puts its public half in place of the real ones in the scratch copy (the
// only copy that changes), and the server below answers the status address with a fresh note signed with it. Specs
// get the private half as VDEX_STATUS_KEY (base64url PKCS#8), to sign notes of their own or to give to the licence
// server they start.
export async function testKey(root) {
  const pair = await codes.newKeyPair(), file = join(root, 'js', 'licence-web.js'), src = readFileSync(file, 'utf8');
  const out = src.replace(/^const KEYS = \{[^\n]*\};$/m, () => `const KEYS = ${JSON.stringify({ 2: pair.publicKey })};`);
  if (out === src) throw new Error('js/licence-web.js has no line "const KEYS = {…};" to put the test key in');
  writeFileSync(file, out);
  return codes.b64u.enc(pair.pkcs8);
}
// A note signed with that key: by default the one the live Worker sends while licences are switched off.
export async function statusNote(key, value = { off: true, at: Date.now() }) { return codes.signNote('status', await codes.importPrivate(key), 2, value); }

// Vdex for Organisations in browser specs. The Worker runs in the spec's own process (tests/org-harness.cjs), and this
// server in the runner's, so a spec's harness writes its address to <root>/.org-harness.json while it runs. This
// server reads that file at each /org request, at a WebSocket upgrade, and for the `org` member of the licence's status
// answer, and passes them through. With no file (every spec that starts no harness) it answers as the live Worker does
// while its ORG variable is unset: /org/status says off, every other /org address 503, and the status answer has no
// `org` member. A request's X-Test-IP header goes through as it is: the harness's Worker takes it for the visitor's
// internet address.
const orgAt = root => { try { const u = new URL(JSON.parse(readFileSync(join(root, '.org-harness.json'), 'utf8')).url); return u.protocol === 'http:' ? u : null; } catch { return null; } };
const isOrg = p => p === '/org' || p.startsWith('/org/');
function orgOff(req, res, p) {
  const off = req.method === 'GET' && p === '/org/status';
  res.writeHead(off ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': off ? 'public, max-age=300' : 'no-store' });
  res.end(JSON.stringify(off ? { mode: 'off' } : { error: 'not-ready' }));
}
function orgPass(req, res, to, p) {
  // On vdex.crowmade.app the app and /org are one origin. Here they are two, so a request from the app's own origin is
  // passed on as from the Worker's, as it is there (a request replayed by a spec's route.fetch() carries the app's
  // Origin but no Sec-Fetch-Site, and the Worker would take it for another site's).
  const own = req.headers.origin && req.headers.origin === `http://${req.headers.host}`;
  const out = httpRequest({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers: { ...req.headers, host: to.host, ...(own ? { origin: `http://${to.host}` } : {}) } }, back => { res.writeHead(back.statusCode, back.headers); back.pipe(res); });
  out.on('error', () => { if (!res.headersSent) orgOff(req, res, p); else res.end(); }); // a harness that has gone: as off
  req.pipe(out);
}
async function orgMember(to) {
  if (!to) return {};
  try { const r = await fetch(new URL('/licence/web/status', to)); const b = await r.json(); return b && b.org ? { org: b.org } : {}; } catch { return {}; }
}

export function serve(root, port = 0, key = process.env.VDEX_STATUS_KEY) {
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (isOrg(p)) { const to = orgAt(root); return to ? orgPass(req, res, to, p) : orgOff(req, res, p); }
    if (p.endsWith('/')) p += 'index.html';
    // The live site's Worker answers this; here licences are switched off, as before the owner switched them on.
    if (p === '/licence/web/status') { const body = JSON.stringify({ on: false, ...(key ? { note: await statusNote(key) } : {}), ...(await orgMember(orgAt(root))) }); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(body); }
    // …and this, as it does for a request from a country with no tax to show (cloudflare/worker.mjs). The page asks for
    // the price whenever its licence state offers Buy, and a browser counts as on its trial until the status answer
    // comes: a page whose answer was late (a busy machine) asked here, was told 404, and its spec counted a script error.
    if (p === '/licence/price') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ price: '20.00', currency: 'USD', country: '', taxed: null })); }
    // …and this, as it does without the Google client's secret: Google's sign-in an hour at a time, as before 1.7.9.
    // Specs that test renewals answer it themselves (tests/specs/186-google-stays-signed-in.cjs).
    if (p === '/google/token') { req.resume(); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify({ error: 'off' })); }
    const file = resolve(root, '.' + p); if (!file.startsWith(resolve(root))) { res.writeHead(403); return res.end(); }
    try { statSync(file); } catch { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(res);
  });
  // The team's live connection: the upgrade is handed to the harness as it came, and bytes then flow both ways.
  server.on('upgrade', (req, socket, head) => {
    const to = isOrg(new URL(req.url, 'http://x').pathname) ? orgAt(root) : null;
    if (!to) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return; }
    const up = connect(Number(to.port), to.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`]; for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${/^host$/i.test(req.rawHeaders[i]) ? to.host : req.rawHeaders[i + 1]}`);
      up.write(lines.join('\r\n') + '\r\n\r\n'); if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy());
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}
