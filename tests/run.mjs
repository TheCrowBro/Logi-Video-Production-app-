#!/usr/bin/env node
// Runs the browser specs in tests/specs against a scratch copy of the app served on localhost.
// Each spec prints PASS / FAIL lines; the run fails if any FAIL appears or a spec crashes.
// VDEX_JOBS=3 npm test runs three specs at a time, on a computer with the room for it; one at a time otherwise.
import { spawn } from 'node:child_process';
import { readdirSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratchCopy, serve, testKey } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '..'), at = f => join(here, 'specs', f);
const only = process.argv.slice(2), jobs = Math.max(1, Math.floor(Number(process.env.VDEX_JOBS)) || 1), alone = jobs === 1;
const out = join(repo, 'tests', 'output'); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
// Each lane has a scratch copy, a server, a key and an output folder of its own (specs rewrite the copy, and publish
// their Worker's address in it), and runs its specs one after another.
const lanes = [];
// A run that ends early must not leave its 40 MB scratch copies behind in the temp folder, nor a spec still running
// against them: whichever way the runner goes (to its end, Ctrl-C, a killed process, a crash, or its output pipe closed
// by whoever was reading it, as in `… | head`), the specs in hand are stopped and the copies removed on the way out.
// With more than one lane, what those specs had said is then printed: a spec that hangs can be told by it.
const clean = () => { for (const l of lanes) { try { if (l.running) l.running.kill(); } catch { /* already gone */ } try { rmSync(l.root, { recursive: true, force: true }); } catch { /* already gone */ } } for (const l of lanes) if (l.held) process.stdout.write(l.held); };
process.on('exit', clean);
process.on('SIGINT', () => process.exit(130)); process.on('SIGTERM', () => process.exit(143));
process.stdout.on('error', () => process.exit(1)); // nobody is reading any more: end quietly instead of crashing on the next line
let failed = 0, passed = 0; const ran = new Set();
const specs = readdirSync(join(here, 'specs')).filter(n => /\.(c?js|mjs)$/.test(n) && (!only.length || only.some(o => n.includes(o)))).sort();
const queue = [...specs]; if (!alone) queue.sort((a, b) => statSync(at(b)).size - statSync(at(a)).size); // the long ones first, so none is left running by itself at the end
// With one lane a spec's lines show as they come; with more, all together when it ends, so that no two specs' lines mix.
async function run(lane, f) {
  let text = ''; lane.held = '';
  const say = t => { if (alone) process.stdout.write(t); else lane.held += t; };
  say(`\n=== ${f} ===\n`);
  const code = await new Promise(res => {
    const child = lane.running = spawn(process.execPath, [at(f)], { env: { ...process.env, S: lane.out, VDEX_ROOT: lane.root, VDEX_URL: lane.url, VDEX_STATUS_KEY: lane.key }, stdio: ['ignore', 'pipe', alone ? 'inherit' : 'pipe'] });
    child.stdout.setEncoding('utf8').on('data', t => { text += t; say(t); });
    if (child.stderr) child.stderr.setEncoding('utf8').on('data', say);
    child.on('close', code => { lane.running = null; res(code); });
  });
  passed += (text.match(/^PASS /gm) || []).length; failed += (text.match(/^FAIL /gm) || []).length;
  if (code !== 0) { failed++; say(`(spec exited with code ${code})\n`); }
  if (lane.held) process.stdout.write(lane.held); lane.held = '';
  ran.add(f);
}
await Promise.all(Array.from({ length: Math.min(jobs, specs.length) }, async (_, i) => {
  const lane = { root: scratchCopy(repo), out: alone ? out : join(out, String(i + 1)), held: '', running: null }; lanes.push(lane); mkdirSync(lane.out, { recursive: true });
  lane.key = await testKey(lane.root); // licences off, with a note signed by a key of this lane's own (tests/lib.mjs)
  const server = await serve(lane.root, 0, lane.key); lane.url = `http://localhost:${server.address().port}/`;
  while (queue.length) await run(lane, queue.shift());
  server.close();
}));
const missed = specs.filter(f => !ran.has(f)); if (missed.length) { failed++; console.log(`\nFAIL not every spec ran: ${missed.join(', ')}`); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
