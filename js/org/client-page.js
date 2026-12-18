// The client page (client.html) of a client share link (B5a, idea 18; docs/organisations-design.md §15.18). Someone
// outside the team opens it from a link a team member made: no Vdex, no account, no install prompt. The key is in the
// address after # (never sent anywhere); the passcode, where the link has one, is typed here. The page asks this site's
// server for the sealed snapshot with the link's proof, opens it here and shows it. Everything the team wrote is put on
// the page as text (textContent): nothing in it can become markup or script. Photos are shown only for a few picture
// types (never SVG, never HTML); every other file is only offered to save, as plain bytes. Loads nothing but itself and
// js/org/clink-crypto.js, and asks nothing of anyone else.
import { readFragment, derive, openSnapshot, openFile } from './clink-crypto.js';

const PBKDF = 310000;   // (proto.js CLINK.pbkdf: written here so the page loads nothing more; spec 352 checks they agree)
const SHOWN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const main = document.getElementById('main');
// An element whose every piece of text is text: el('p', { class: 'x' }, 'words', child).
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : String(v)); }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false && c !== '') e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
const say = (title, text, extra) => { main.replaceChildren(el('div', { class: 'msg' }, el('h1', {}, title), text ? el('p', {}, text) : null, extra || null, foot())); main.focus(); };
const foot = (snap, at) => el('footer', { class: 'foot' },
  snap ? el('p', {}, `Shared by ${snap.team || 'a team'} with Vdex. Read-only.` + (at && at.up ? ` Updated ${when(at.up)}.` : '') + (at && at.exp ? ` This link works until ${when(at.exp)}.` : '')) : null,
  el('p', {}, 'Something wrong with this page? Write to ', el('a', { href: 'mailto:support@crowmade.app' }, 'support@crowmade.app'), '.'));
const when = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const day = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
const sizeText = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const money = (n, cur) => (n == null ? '' : (cur ? cur + ' ' : '') + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fileName = s => String(s || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'file';

// Framed by another page (which the server's frame-ancestors forbids anyway): nothing is opened.
const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();

async function ask(link, d, i) {
  const r = await fetch('/org/c/' + link.tid + '/' + link.cid + (i === undefined ? '' : '/' + i), { headers: { 'X-Vdex-Proof': d.proof, 'X-Vdex-Holder': d.holder }, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  if (r.ok) return i === undefined ? r.json() : new Uint8Array(await r.arrayBuffer());
  let body = {}; try { body = await r.json(); } catch { /* not JSON */ }
  throw Object.assign(new Error(body.error || String(r.status)), { status: r.status, retry: Number(body.retry) || 0 });
}

async function open(link, passcode = '') {
  const d = await derive({ tid: link.tid, cid: link.cid, key: link.key, passcode, rounds: PBKDF });
  let got;
  try { got = await ask(link, d); } catch (e) {
    if (e.status === 404) return link.pass ? passForm(link, 'That passcode did not open it, or the link has ended or been turned off. Check the passcode and try again (after too many wrong ones, it waits a while).') : say('This link has ended', 'It may have reached its end date, or the team that shared it turned it off. Ask whoever sent it for a new link.');
    if (e.status === 429) return say('Please wait a little', `Too many tries for now. Try again in ${Math.max(1, Math.ceil(e.retry / 60000))} minutes.`, link.pass ? el('p', {}, el('button', { class: 'btn', type: 'button', onclick: () => passForm(link) }, 'Try again')) : null);
    return say('This could not be opened just now', 'Check the connection and reload the page.');
  }
  const snap = await openSnapshot({ enc: d.enc, tid: link.tid, cid: link.cid, ct: got.ct });
  if (!snap) return say('This link could not be opened', 'It may have been copied only in part. Ask whoever sent it to send it again.');
  show(link, d, snap, got);
}

function passForm(link, problem = '') {
  const input = el('input', { id: 'pass', type: 'password', autocomplete: 'off', required: true, minlength: 6, 'aria-describedby': problem ? 'pass-say' : null });
  const go = el('button', { class: 'btn primary', type: 'submit' }, 'Open');
  const form = el('form', { class: 'pass', onsubmit: async e => { e.preventDefault(); if (!input.value) return; go.disabled = true; go.textContent = 'Opening…'; await open(link, input.value); } },
    el('label', { for: 'pass' }, 'Passcode'), input, problem ? el('p', { id: 'pass-say', class: 'problem', role: 'alert' }, problem) : null, go);
  main.replaceChildren(el('div', { class: 'msg' }, el('h1', {}, 'This link has a passcode'), el('p', {}, 'Type the passcode you were given with the link.'), form, foot()));
  input.focus();
}

const section = (title, ...kids) => el('section', { 'aria-label': title }, el('h2', {}, title), ...kids);
const kv = rows => el('dl', { class: 'kv' }, rows.filter(([, v]) => v).map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
const table = (head, rows) => el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, head.map(x => el('th', { scope: 'col' }, x)))), el('tbody', {}, rows.map(r => el('tr', {}, r.map(c => el('td', {}, c)))))));

function show(link, d, s, at) {
  const dates = s.endDate && s.endDate !== s.date ? `${day(s.date)} to ${day(s.endDate)}` : day(s.date);
  const parts = [el('header', {}, el('p', { class: 'eyebrow' }, s.team || ''), el('h1', {}, s.title || 'Shoot'), el('p', { class: 'sub' }, [dates, s.client, s.type, s.status].filter(Boolean).join(' · ')))];
  if (s.schedule) {
    const sc = s.schedule;
    parts.push(section('Times and schedule', kv([['Start', s.start], ['End', s.end], ['General call', sc.general], ['Lunch', sc.lunch], ['Wrap', sc.wrap]]),
      sc.rows && sc.rows.length ? table(['Day', 'Time', 'What'], sc.rows.map(r => [day(r.date) || '', r.time || '—', r.item || ''])) : null));
  }
  if (s.location && (s.location.venue || s.location.address)) parts.push(section('Location', el('p', { class: 'pre' }, [s.location.venue, s.location.address].filter(Boolean).join('\n'))));
  if (s.crew && s.crew.length) parts.push(section('Who is on', table(['Name', 'Role', 'Call', ...(s.crew.some(c => c.phone || c.email) ? ['Contact'] : [])], s.crew.map(c => [c.name, c.role, c.call || '', ...(s.crew.some(x => x.phone || x.email) ? [[c.phone ? el('a', { href: 'tel:' + c.phone.replace(/[^0-9+]/g, '') }, c.phone) : '', c.phone && c.email ? ' · ' : '', /^[^\s@<>"]+@[^\s@<>"]+$/.test(c.email || '') ? el('a', { href: 'mailto:' + c.email }, c.email) : (c.email || '')]] : [])]))));
  if (s.callsheet) parts.push(section('On the day', kv([['Weather', s.callsheet.weather], ['Dress', s.callsheet.dress], ['Instructions', s.callsheet.notes], ['Emergency', s.callsheet.emergency]])));
  if (s.deliverables && s.deliverables.length) parts.push(section('Deliverables', table(['What', 'Length', 'Due', 'Status'], s.deliverables.map(x => [x.name, x.duration, day(x.due), x.status]))));
  if (s.notes) parts.push(section('Notes', el('p', { class: 'pre' }, s.notes)));
  if (s.money) for (const [k, label] of [['quote', 'Quote'], ['invoice', 'Invoice']]) {
    const doc = s.money[k]; if (!doc) continue; const cur = s.money.currency;
    parts.push(section(label + (doc.number ? ' ' + doc.number : ''), table(['Item', 'Qty', 'Price', 'Amount'], doc.lines.map(l => [l.desc, l.qty == null ? '' : String(l.qty), money(l.price, cur), money((l.qty == null ? 1 : l.qty) * (l.price || 0), cur)])),
      kv([['Subtotal', money(doc.sub, cur)], [`${doc.taxLabel} ${doc.taxRate}%`, doc.tax ? money(doc.tax, cur) : ''], ['Total', money(doc.total, cur)], ['Paid', doc.paid ? money(doc.paid, cur) : ''], ['Due', day(doc.due)], ['Status', doc.status]]), doc.notes ? el('p', { class: 'pre' }, doc.notes) : null));
  }
  if (s.files && s.files.length) parts.push(section('Photos and files', el('ul', { class: 'files' }, s.files.map(f => fileItem(link, d, f)))));
  main.replaceChildren(el('article', { class: 'paper' }, parts), foot(s, at));
  document.title = (s.title || 'Shared with you') + (s.team ? ' · ' + s.team : '');
  main.focus();
}
function fileItem(link, d, f) {
  const picture = SHOWN.includes(f.type), box = el('div', { class: 'file-shown' });
  const get = async () => { const sealed = await ask(link, d, f.i); return openFile({ tid: link.tid, cid: link.cid, i: f.i, key: f.key, n: f.n, box: sealed }); };
  const b = el('button', { class: 'btn', type: 'button', onclick: async () => {
    b.disabled = true; const was = b.textContent; b.textContent = 'Opening…';
    try {
      const bytes = await get();
      if (picture) { const url = URL.createObjectURL(new Blob([bytes], { type: f.type })); box.replaceChildren(el('img', { src: url, alt: f.name || 'Photo' })); b.hidden = true; return; }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })), a = el('a', { href: url, download: fileName(f.name) });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60e3);
    } catch (e) { box.replaceChildren(el('p', { class: 'problem', role: 'alert' }, e && e.status === 429 ? 'Too many downloads for now: try again later.' : 'This file could not be opened.')); }
    b.disabled = false; b.textContent = was;
  } }, picture ? 'Show' : 'Save');
  return el('li', {}, el('span', { class: 'file-name' }, f.name || 'file'), el('span', { class: 'muted' }, ' ' + sizeText(f.size || 0)), ' ', b, box);
}

if (framed) { document.documentElement.hidden = true; }
else {
  const link = readFragment(location.hash);
  if (!link) say('This link is not complete', 'Part of the address seems to be missing. Ask whoever sent it to send it again, and open it whole.');
  else if (link.pass) passForm(link);
  else open(link).catch(() => say('This could not be opened just now', 'Check the connection and reload the page.'));
}
