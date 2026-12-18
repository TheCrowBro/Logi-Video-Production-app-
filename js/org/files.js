// Vdex for Organisations: photos and files in chat, sealed on the device, sent in chunks, resumable
// (docs/organisations-design.md §9.6, §25.13). A file gets a key and a nonce prefix of its own, which ride inside the
// sealed message that carries the file; the server sees sizes only. It is cut into chunks of 4 MiB, each sealed with
// its number and the count of chunks, so a file cannot be cut short or its chunks swapped unseen.
//
// One file key seals one sequence of bytes only. So every chunk is sealed exactly once, before anything is sent, and
// the sealed chunks wait in the cache (`blobs`, sealed again like everything there) until the server has each: a
// reload, or a break in the connection, sends the same sealed bytes again and never a fresh sealing. An upload whose
// chunks could not all be kept (the browser's storage is full) goes on in one run and cannot be taken up again.
import { LIMITS, scopeOfRoom } from './proto.js';
import { newFile, sealChunk, openChunk, EnvelopeError } from './envelope.js';
import { opened } from './smaller.js';
import { ApiError } from './api.js';

const metaKey = fid => 'upload:' + fid;
const stopped = signal => { if (signal && signal.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError'); };
// (z, raw: packed without loss, and the size unpacked; hash: of the bytes the person gets back. Make smaller, §9.6.1)
const fileOf = up => ({ fid: up.fid, name: up.name, type: up.type, size: up.size, n: up.n, key: up.key, nonce: up.nonce, ...(up.z ? { z: up.z, raw: up.raw } : {}), ...(up.hash ? { hash: up.hash } : {}) });
const running = new Map(); // fid → the send that is under way in this tab

// What waits in `blobs` beyond uploads that are still open is tidied: chunks no upload names any more go, and what
// else is kept there (thumbnails and files kept for offline reading) is held to 50 MiB, oldest first.
async function tidy(x) {
  const open = new Set((await x.db.all('meta', { from: 'upload:', to: 'upload:\uffff' })).map(m => m.value.fid));
  const rest = (await x.db.all('blobs', { keys: true })).filter(b => !(Array.isArray(b.key) && typeof b.key[1] === 'number' && open.has(b.key[0])));
  const orphans = rest.filter(b => Array.isArray(b.key) && typeof b.key[1] === 'number'), kept = rest.filter(b => !orphans.includes(b)).sort((a, b) => a.at - b.at);
  let total = kept.reduce((n, b) => n + b.size, 0); const dels = orphans.map(b => b.key);
  while (total > LIMITS.blobsCache && kept.length) { const b = kept.shift(); total -= b.size; dels.push(b.key); }
  if (dels.length) await x.db.tx(['blobs'], t => { for (const k of dels) t.del('blobs', k); });
}

// upload(team, { room, blob, name, type, z, raw, hash, onProgress, signal }) → { fid, name, type, size, n, key, nonce,
// z?, raw?, hash? }: what a message's `files` carries. z, raw: `blob` is packed (smaller.js pack()) from `raw` bytes;
// hash: smaller.js treeHash() of what the person gets back (the bytes before packing). The bytes are reserved against the team's quota first. onProgress({ fid, sealed, sent, n }).
// The message that names the file is the caller's to send; a finished upload no message names is deleted after a day.
export async function upload(team, { room, blob, name = '', type = '', z = '', raw = 0, hash = '', onProgress, signal } = {}) {
  const x = team._;
  if (!scopeOfRoom(room) || !blob || !(blob.size > 0)) throw new ApiError('bad-request', { status: 400 });
  if (blob.size > LIMITS.fileBytes) throw new ApiError('file-size', { status: 413 });
  await tidy(x).catch(() => {});
  const size = blob.size, n = Math.max(1, Math.ceil(size / LIMITS.chunk));
  const r = await x.req('files', { body: { room, size, n }, signal }), file = newFile();
  const up = { fid: r.fid, room, name: String(name || blob.name || '').slice(0, LIMITS.fileName), type: String(type || blob.type || '').slice(0, 100), size, n, key: file.key, nonce: file.nonce, ...(z ? { z, raw } : {}), ...(hash ? { hash } : {}), sealed: 0, sent: 0, at: Date.now() };
  await x.db.put('meta', metaKey(up.fid), up);
  const tell = () => { if (onProgress) { try { onProgress({ fid: up.fid, sealed: up.sealed, sent: up.sent, n }); } catch { /* the caller's */ } } };
  const sealAt = async i => sealChunk(file, up.fid, i, n, new Uint8Array(await blob.slice(i * LIMITS.chunk, (i + 1) * LIMITS.chunk).arrayBuffer()));
  let kept = true;
  for (let i = 0; i < n && kept; i++) {
    stopped(signal);
    try { await x.db.put('blobs', [up.fid, i], await sealAt(i)); up.sealed = i + 1; tell(); } catch (e) { if (e && (e.name === 'ApiError' || e.name === 'EnvelopeError' || e.name === 'CacheError')) throw e; kept = false; } // no room to keep it
  }
  await x.db.put('meta', metaKey(up.fid), up);
  // No room to keep the rest: each chunk that is not in the cache is sealed (once) as it is sent, in this run only.
  return send(team, up, { onProgress, signal, make: kept ? null : sealAt });
}
async function send(team, up, { onProgress, signal, make = null } = {}) {
  if (running.has(up.fid)) return running.get(up.fid);
  const x = team._, p = (async () => {
    const st = await x.req('file', { params: { fid: up.fid }, signal });
    const have = new Set(st.have || []), todo = []; for (let i = 0; i < up.n; i++) if (!have.has(i)) todo.push(i);
    up.sent = up.n - todo.length;
    const tell = () => { if (onProgress) { try { onProgress({ fid: up.fid, sealed: up.sealed, sent: up.sent, n: up.n }); } catch { /* the caller's */ } } };
    const one = async () => {
      for (;;) {
        const i = todo.shift(); if (i === undefined) return;
        stopped(signal);
        const bytes = (await x.db.get('blobs', [up.fid, i])) || (make ? await make(i) : null);
        if (!bytes) throw new ApiError('not-found', { status: 404 });      // sealed in a run that is over, and not kept: this upload cannot go on
        await x.req('chunk', { params: { fid: up.fid, i }, bytes, signal });
        up.sent++;
        await x.db.tx(['blobs', 'meta'], t => { t.del('blobs', [up.fid, i]); t.put('meta', metaKey(up.fid), up); });
        tell();
      }
    };
    if (!st.done) {
      const ends = await Promise.allSettled([one(), one()]), bad = ends.find(e => e.status === 'rejected');   // two at a time; both settle before this run is over
      if (bad) throw bad.reason;
      await x.req('fileDone', { params: { fid: up.fid }, signal });
    }
    await x.db.tx(['meta', 'blobs'], t => { t.del('meta', metaKey(up.fid)); for (let i = 0; i < up.n; i++) t.del('blobs', [up.fid, i]); });
    return fileOf(up);
  })().finally(() => running.delete(up.fid));
  running.set(up.fid, p);
  return p;
}
// pending(team) → [{ fid, name, sent, n, whole }]: uploads that were begun and are not finished. whole: every chunk
// was sealed and kept, so it can be taken up again.
export async function pending(team) {
  return (await team._.db.all('meta', { from: 'upload:', to: 'upload:\uffff' })).map(({ value: up }) => ({ fid: up.fid, name: up.name, sent: up.sent || 0, n: up.n, whole: up.sealed === up.n }));
}
// resume(team, fid, { onProgress, signal }) → the file: asks the server which chunks it has, and sends the rest as
// they were sealed. ApiError('not-found'): no such upload here, or its chunks were not all kept.
export async function resume(team, fid, { onProgress, signal } = {}) {
  const up = await team._.db.get('meta', metaKey(fid));
  if (!up) throw new ApiError('not-found', { status: 404 });
  try { return await send(team, up, { onProgress, signal }); } catch (e) { if (e instanceof ApiError && e.code === 'not-found') await forget(team._, up); throw e; }
}
const forget = (x, up) => x.db.tx(['meta', 'blobs'], t => { t.del('meta', metaKey(up.fid)); for (let i = 0; i < up.n; i++) t.del('blobs', [up.fid, i]); });
// cancel(team, fid): the upload is dropped here and on the server, and its bytes given back to the quota.
export async function cancel(team, fid) {
  const x = team._, up = await x.db.get('meta', metaKey(fid));
  try { await x.req('file', { params: { fid }, method: 'DELETE' }); } catch (e) { if (!(e instanceof ApiError)) throw e; }
  if (up) await forget(x, up);
  return true;
}
// One chunk of a file a message carries, fetched and opened. A chunk that does not open under the file's own key, at
// its own place among the file's count of chunks, is refused (EnvelopeError).
const chunkOf = async (x, file, i, signal) => openChunk(file, file.fid, i, file.n, await x.req('chunk', { params: { fid: file.fid, i }, signal }));
// Bytes that are not what their message says (packed bytes that do not unpack to its size, or not to its hash).
const notSo = why => new EnvelopeError('file', why);
// The stored bytes of a file, opened chunk by chunk, one chunk in memory at a time.
function stored(team, file, { onProgress, signal } = {}) {
  let i = 0;
  return new ReadableStream({ async pull(ctl) {
    if (i >= file.n) return ctl.close();
    try { stopped(signal); ctl.enqueue(await chunkOf(team._, file, i++, signal)); if (onProgress) { try { onProgress({ fid: file.fid, got: i, n: file.n }); } catch { /* the caller's */ } } if (i >= file.n) ctl.close(); } catch (e) { ctl.error(e); }
  } });
}
// download(team, file, { onProgress, signal }) → Blob, opened chunk by chunk: what the person gets back (unpacked, and
// checked against its hash, where its message says so). onProgress({ fid, got, n }).
export async function download(team, file, { onProgress, signal } = {}) {
  const parts = []; let size = 0;
  const r = opened(stored(team, file, { onProgress, signal }), file, notSo).getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); size += value.length; }
  if (size !== (file.z ? file.raw : file.size)) throw new ApiError('bad-request', { status: 400 });   // not the size its message says
  return new Blob(parts, { type: file.type || 'application/octet-stream' });
}
// stream(team, file) → a ReadableStream of the file's bytes as the person gets them back, one chunk in memory at a time.
export function stream(team, file) { return opened(stored(team, file), file, notSo); }
