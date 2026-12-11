// A request body read only up to a cap (cloudflare/google-token.mjs and cloudflare/ical.mjs read 4 KB at most).
// Past the cap the rest of the body is read and thrown away, up to 64 KB more, before the answer goes: cancelling it
// at once makes the runtime cut the connection while the asker is still sending, and an HTTP/1.1 client (undici,
// Node's fetch) then reports the cut ('fetch failed', EPIPE) and never sees the 400. Anything longer is cancelled.
export async function dropRest(reader) {
  try {
    for (let m = 0; m < 65536;) { const { done, value } = await reader.read(); if (done) return; m += value.byteLength; }
    await reader.cancel();
  } catch { /* gone */ }
}
