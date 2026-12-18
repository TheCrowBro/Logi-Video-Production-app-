// Vdex for Organisations, the server: file chunks in R2 (docs/organisations-design.md §9.6, §10.7). Bucket
// `vdex-org-files`; a chunk's key is t/<tid>/f/<fid>/<i>. Chunks are sealed on the device: R2 holds no names and
// nothing the server can read. A chunk goes through the Worker as a stream and is never held whole in memory; the
// team's object says first whether it may be put or read, and what size it must have, and is asked nothing more.
// What is really in the bucket is asked of the bucket itself (a list by prefix), never remembered beside it.
import { LIMITS } from '../../js/org/proto.js';
import { reply, no, team } from './secrets.mjs';

export const chunkKey = (tid, fid, i) => `t/${tid}/f/${fid}/${i}`;
// The sealed size chunk `i` of a file must have: every chunk is LIMITS.chunk of the file plus the 16-byte tag, but
// the last, which is what is left.
export const chunkSize = (size, n, i) => (i < n - 1 ? LIMITS.chunk : size - (n - 1) * LIMITS.chunk) + 16;
export const chunksOf = size => Math.max(1, Math.ceil(size / LIMITS.chunk));

// Which chunks of a file are in the bucket, each with its size.
export async function have(env, tid, fid) {
  const prefix = `t/${tid}/f/${fid}/`, out = {}; let cursor;
  do {
    const page = await env.ORG_FILES.list({ prefix, cursor, limit: 1000 });
    for (const o of page.objects) out[o.key.slice(prefix.length)] = o.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}
// Deletes up to `max` objects under a prefix (a file's chunks, or a whole team's). true when nothing is left.
export async function removePrefix(env, prefix, max = 2000) {
  let left = max, cursor;
  for (;;) {
    const page = await env.ORG_FILES.list({ prefix, cursor, limit: Math.min(1000, left) });
    if (page.objects.length) await env.ORG_FILES.delete(page.objects.map(o => o.key));
    left -= page.objects.length;
    if (!page.truncated) return true;
    if (left <= 0) return false;
    cursor = page.cursor;
  }
}
export const removeFile = (env, tid, fid) => removePrefix(env, `t/${tid}/f/${fid}/`);
// Chunks under a team's files whose file has no row (`known(fid)` false): a deletion that failed, or a chunk that
// landed after its file was deleted. Up to `pages` pages of the bucket a call, from `cursor`; → { cursor } to go on
// from, or null when the whole prefix has been looked at.
export async function sweepFiles(env, tid, cursor, known, pages = 3) {
  const prefix = `t/${tid}/f/`;
  for (let i = 0; i < pages; i++) {
    const page = await env.ORG_FILES.list({ prefix, cursor: cursor || undefined, limit: 1000 });
    const gone = page.objects.map(o => o.key).filter(k => !known(k.slice(prefix.length).split('/')[0]));
    if (gone.length) await env.ORG_FILES.delete(gone);
    if (!page.truncated) return { cursor: null };
    cursor = page.cursor;
  }
  return { cursor };
}

/* ------------------------------------------- the Worker's side of the routes ------------------------------------------- */
// PUT /t/:t/files/:fid/:i. The length is known and checked before a byte is read; the team's object says whether this
// member may put this chunk and that the length is the one the file's size gives.
export async function putChunk(request, env, auth, { t, fid, i }) {
  const len = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(len) || len < 1) return no('bad-request');
  if (len > LIMITS.chunkSealed) return no('too-large');
  const r = await team(env, t, 'chunkPut', { x: auth, p: { fid, i: Number(i), len } });
  if (r.status !== 200) return reply(r.body, r.status);
  const key = chunkKey(t, fid, Number(i));
  await env.ORG_FILES.put(key, request.body); // streamed: the request carries its length
  // The file may have been deleted while the body was on its way (after the team said yes, and after the deletion
  // listed the file's chunks): the team is asked again, and a chunk no file row counts any more is taken out at once.
  // (Were the team not to answer, the alarm's sweep takes it out later: sweepFiles.)
  const kept = await team(env, t, 'chunkKept', { x: auth, p: { fid } });
  if (kept.status === 200 && kept.body.kept === false) { await env.ORG_FILES.delete(key).catch(() => {}); return no('not-found'); }
  return reply({ ok: true });
}
// GET /t/:t/files/:fid/:i: the sealed chunk, streamed from the bucket.
export async function getChunk(env, auth, { t, fid, i }) {
  const r = await team(env, t, 'chunkGet', { x: auth, p: { fid, i: Number(i) } });
  if (r.status !== 200) return reply(r.body, r.status);
  const o = await env.ORG_FILES.get(chunkKey(t, fid, Number(i)));
  if (!o) return no('not-found');
  return new Response(o.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
// GET /t/:t/files/:fid: its size, its chunk count, which chunks are there, whether it is finished.
export async function fileState(env, auth, { t, fid }) {
  const r = await team(env, t, 'fileState', { x: auth, p: { fid } });
  if (r.status !== 200) return reply(r.body, r.status);
  const got = await have(env, t, fid), list = [];
  for (let i = 0; i < r.body.n; i++) if (got[i] === chunkSize(r.body.size, r.body.n, i)) list.push(i);
  return reply({ size: r.body.size, n: r.body.n, have: list, done: r.body.done });
}
// POST /t/:t/files/:fid/done: every chunk must be in the bucket at its size, or the upload is not finished.
export async function fileDone(env, auth, { t, fid }) {
  const r = await team(env, t, 'fileState', { x: auth, p: { fid, mine: true } });
  if (r.status !== 200) return reply(r.body, r.status);
  if (r.body.done) return reply({ ok: true }); // sent again after a lost answer
  const got = await have(env, t, fid);
  for (let i = 0; i < r.body.n; i++) if (got[i] !== chunkSize(r.body.size, r.body.n, i)) return no('bad-request', { missing: i });
  const d = await team(env, t, 'fileDone', { x: auth, p: { fid } });
  return reply(d.body, d.status);
}
