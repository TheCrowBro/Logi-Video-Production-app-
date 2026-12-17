// Vdex for Organisations: client share links on screen (B5a, idea 18; docs/organisations-design.md §15.18). A booking's
// Client links sheet (from its page: the shell's 'booking' hook) lists that booking's live links and makes a new one,
// ticking what it shows; the Team page's Client links card lists every live link of the team to an admin (a member sees their own). Who made each, when, what
// it shows, when it ends and how often it was opened (a count, nothing about who). The maker copies their link again,
// updates it (same address, a new snapshot), changes what it shows or revokes it; an admin revokes any. A link whose maker
// has left or was removed stays until it ends, frozen, shown as made by them, no longer in the team. Loaded with
// import() only, when one of these is opened.
import { h, toast } from '../util.js';
import * as store from '../store.js';
import { CLINK, roomOfBooking } from './proto.js';
import { flow, act, said, plural, refusedOut, out } from './members.js';
import { css } from './where.js';
import { PART_WORDS, defaultParts, list, make, put, revoke, openMeta, addressOf, mayMake, stale } from './clinks.js';

const DAYS = [7, 14, 30, 60, 90, 180].filter(d => d <= CLINK.maxDays);
const dateText = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const base = () => (/^https?:$/.test(location.protocol) ? new URL('./', location.href).href : 'https://vdex.crowmade.app/');
const roomOf = (T, b) => { const k = T._.ridKey.get('booking:' + b.id); return k ? roomOfBooking(k) : ''; };
const whoOf = (T, mid) => (mid === T.me.mid ? 'You' : (T.member(mid) || {}).name || 'Someone who has left');
// Who made a link, as its row says it: a maker no longer in the team (`gone`, from the server) is named as such.
export const madeBy = (T, l) => (!l.gone ? whoOf(T, l.mid) : (T.member(l.mid) || {}).name ? `Made by ${T.member(l.mid).name}, no longer in the team` : 'Made by someone no longer in the team');
const showsText = parts => parts.filter(p => p !== 'contacts').map(p => PART_WORDS[p][0].split(':')[0].replace('…with their ', '')).join(', ') + (parts.includes('contacts') ? ' (with contacts)' : '');
const copy = async text => { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { toast('Select the link and copy it'); } };
// (Links full: an admin sees every link and can revoke one; a member sees only their own, so the links filling it, a
// departed maker's frozen ones among them, may be ones only an admin can revoke.)
export const sayErr = (e, T) => { const fix = T && T.me && T.me.role === 'admin' ? 'revoke one first.' : 'revoke one of yours, or ask an admin to revoke one.';
  return e && e.code === 'not-found' && e.body && e.body.why === 'booking' ? 'This booking is no longer on the team’s server (deleted or archived), so it cannot have a client link.' : e && e.code === 'links-full' ? (e.body && e.body.why === 'booking' ? `A booking can have at most ${CLINK.perBooking} live client links: ${fix}` : `Your team can have at most ${CLINK.perTeam} live client links (${CLINK.trialTeam} before it pays): ${fix}`) : null; };

// One link as a list row. `meta`: the maker's note, opened on this device (theirs only).
function row(T, l, meta, again) {
  const mine = l.mid === T.me.mid, address = meta ? addressOf(base(), meta, T.tid) : '';
  return h('li', { class: 'org-clink', 'data-clink': l.cid },
    h('p', null, h('strong', null, `${madeBy(T, l)}, ${dateText(l.at)}`), h('span', { class: 'muted small' }, ` · ends ${dateText(l.exp)} · opened ${plural(l.views, 'time')}${l.pass ? ' · passcode' : ''}${l.files ? ' · ' + plural(l.files, 'file') : ''}`)),
    h('p', { class: 'small' }, 'Shows: ' + (showsText(l.parts) || 'the title and dates')),
    l.gone ? h('p', { class: 'muted small org-clink-frozen' }, 'Frozen: no one can update it, since only its maker’s devices held its key. It stays open until it ends, its booking is deleted or archived, or an admin revokes it.') : null,
    meta && meta.keep ? h('p', { class: 'muted small' }, 'Kept up to date from your devices when the booking changes.') : null,
    h('div', { class: 'actions' },
      mine && meta ? h('button', { class: 'btn ghost small', type: 'button', 'data-clink-copy': '', onclick: () => copy(address) }, 'Copy link') : null,
      mine && meta ? h('button', { class: 'btn ghost small', type: 'button', 'data-clink-update': '', disabled: !!out(T), onclick: async e => { e.target.disabled = true; try { await put(T, store.db, l, meta); toast('Updated: the link now shows the booking as it is.'); again(); } catch (err) { toast((err && err.said && err.message) || 'It could not be updated. Check the connection and try again.'); } e.target.disabled = false; } }, 'Update now') : null,
      mine && !meta ? h('span', { class: 'muted small' }, 'Made on a device of yours this one cannot open it from.') : null,
      mine || T.me.role === 'admin' ? h('button', { class: 'btn ghost small', type: 'button', 'data-clink-revoke': '', 'aria-label': `Revoke the link ${whoOf(T, l.mid) === 'You' ? 'you' : whoOf(T, l.mid)} made on ${dateText(l.at)}${l.gone ? ' (no longer in the team)' : ''}`, onclick: async e => {
        if (!confirm('Revoke this link? Whoever has it can no longer open it, at once.')) return;
        e.target.disabled = true; try { await revoke(T, l.cid); toast('Revoked'); again(); } catch { toast('It could not be revoked. Check the connection and try again.'); e.target.disabled = false; }
      } }, 'Revoke') : null));
}
async function rows(T, links) { const out2 = []; for (const l of links) out2.push([l, await openMeta(T, l)]); return out2; }

// The booking's sheet: its live links, and New client link.
export function bookingSheet(T, b) {
  if (!mayMake(T) || refusedOut(T)) return null;
  css('people');
  const F = flow('Client links · ' + (b.title || 'Booking'), { keeps: true }), room = roomOf(T, b);
  const show = async () => {
    F.step('Client links · ' + (b.title || 'Booking'), h('p', { class: 'muted small', role: 'status' }, 'Loading…'));
    let r; try { r = await list(T); } catch { F.step('Client links', h('p', null, 'The links could not be loaded. Check the connection and try again.')); return; }
    const mine = await rows(T, (r.links || []).filter(l => (room && l.room === room)));
    if (!F.alive) return;
    F.step('Client links · ' + (b.title || 'Booking'),
      h('p', { class: 'small' }, 'A read-only page of this booking for someone outside the team: a client, an agency, a venue. They need no Vdex and no account. You choose what it shows.'),
      mine.length ? h('ul', { class: 'org-people-list org-clink-list' }, mine.map(([l, m]) => row(T, l, m, show))) : h('p', { class: 'muted small' }, 'No live client links for this booking.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-clink-new': '', disabled: !!out(T) || !room, onclick: () => makeStep(F, T, b, show) }, 'New client link…')),
      !room ? h('p', { class: 'muted small' }, 'This booking has not reached the team’s server yet: try again once it has synced.') : null);
  };
  show();
  return F;
}

// The booking's photos and files in its chat, as this device holds them (the newest page is fetched once).
async function chatFiles(T, b) {
  const room = roomOf(T, b); if (!room || !T._.sync) return [];
  try { await T._.sync.tail(room); } catch { /* offline: what is held */ }
  const c = await T._.sync.chat(room), out3 = [];
  for (const m of [...c.msgs.values()].sort((x, y) => y.seq - x.seq)) if (!m.gone && Array.isArray(m.files)) for (const f of m.files) if (f && f.fid && (f.z ? f.raw : f.size) <= CLINK.fileBytes) out3.push(f);
  return out3.slice(0, 60);
}
function makeStep(F, T, b, back) {
  const parts = new Set(defaultParts()), pick = new Set();
  const tick = (k, label) => { const id = 'org-clink-p-' + k; const i = h('input', { id, type: 'checkbox', checked: parts.has(k), onchange: e => { if (e.target.checked) parts.add(k); else parts.delete(k); files.hidden = !parts.has('files'); } }); return h('div', { class: 'check' }, i, h('label', { for: id }, label)); };
  const files = h('fieldset', { class: 'org-clink-files', hidden: true }, h('legend', null, 'Which photos and files'), h('p', { class: 'muted small' }, 'Loading the booking’s chat…'));
  chatFiles(T, b).then(list2 => { files.replaceChildren(h('legend', null, 'Which photos and files'), list2.length ? list2.map((f, n) => { const id = 'org-clink-f-' + n; return h('div', { class: 'check' }, h('input', { id, type: 'checkbox', onchange: e => { if (e.target.checked) pick.add(f); else pick.delete(f); } }), h('label', { for: id }, `${f.name || 'file'} (${Math.max(1, Math.round((f.z ? f.raw : f.size) / 1024))} KB)`)); }) : h('p', { class: 'muted small' }, 'The booking’s chat has no photos or files on this device.'), h('p', { class: 'muted small' }, `At most ${CLINK.files}, each up to ${Math.round(CLINK.fileBytes / 1048576)} MB and ${Math.round(CLINK.linkBytes / 1048576)} MB in all. They count towards your team’s storage while the link lives.`)); }, () => {});
  const days = h('select', { id: 'org-clink-days' }, DAYS.map(d => h('option', { value: String(d), selected: d === CLINK.days }, plural(d, 'day'))));
  const pass = h('input', { id: 'org-clink-pass', type: 'password', autocomplete: 'new-password', minLength: CLINK.passMin, 'aria-describedby': 'org-clink-pass-hint' });
  const keep = h('input', { id: 'org-clink-keep', type: 'checkbox' }), sure = h('input', { id: 'org-clink-sure', type: 'checkbox' });
  const mayMoney = T.can('money');
  F.step('New client link',
    h('fieldset', { class: 'org-clink-parts' }, h('legend', null, 'What it shows (besides the title, client and dates)'),
      CLINK.parts.filter(k => k !== 'money' || mayMoney).map(k => tick(k, PART_WORDS[k][0]))),
    files,
    h('p', { class: 'muted small' }, 'Never anyone’s pay rate, the budget, equipment values or anyone’s emergency contact.' + (mayMoney ? ' Amounts only if you tick the quote and invoice.' : '')),
    h('div', { class: 'field' }, h('label', { for: 'org-clink-days' }, 'Works for'), days),
    h('div', { class: 'field' }, h('label', { for: 'org-clink-pass' }, 'Passcode (optional)'), pass, h('span', { class: 'muted small', id: 'org-clink-pass-hint' }, `At least ${CLINK.passMin} characters. Send it separately from the link. It cannot be changed later.`)),
    h('div', { class: 'check' }, keep, h('label', { for: 'org-clink-keep' }, 'Keep it up to date when the booking changes')),
    h('p', { class: 'small org-clink-warn' }, 'Anyone who has the link (and the passcode, if you set one) can read what you tick, until it ends or is revoked. Your team is responsible for whom it is shared with.'),
    h('div', { class: 'check' }, sure, h('label', { for: 'org-clink-sure' }, 'I understand')),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: back }, 'Back'),
      act(F, 'Make link', async () => {
        if (!sure.checked) throw said('Tick that you understand first.');
        if (pass.value && pass.value.length < CLINK.passMin) throw said(`A passcode needs at least ${CLINK.passMin} characters.`);
        if (parts.has('files') && !pick.size) parts.delete('files');
        const fm = await import('./files.js');
        let r; try { r = await make(T, store.db, store.byId('bookings', b.id) || b, { parts: CLINK.parts.filter(p => parts.has(p)), days: Number(days.value), passcode: pass.value, keep: keep.checked, files: [...pick], fetch: f => fm.download(T, f) }); }
        catch (e) { const w = sayErr(e, T); if (w) throw said(w); throw e; }
        done(F, T, b, r, back);
      })));
}
function done(F, T, b, r, back) {
  const address = addressOf(base(), r.meta, T.tid);
  const field = h('input', { id: 'org-clink-addr', type: 'text', readOnly: true, value: address, onfocus: e => e.target.select() });
  F.step('Client link made',
    h('div', { class: 'field' }, h('label', { for: 'org-clink-addr' }, 'The link'), field),
    h('p', { class: 'muted small' }, r.meta.pass ? 'Send the passcode separately (by phone, or another message).' : 'Anyone who has it can read it: send it only to those it is for.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', 'data-clink-copy': '', onclick: () => copy(address) }, 'Copy link'),
      navigator.share ? h('button', { class: 'btn ghost', type: 'button', onclick: () => navigator.share({ title: b.title || 'Shoot', url: address }).catch(() => {}) }, 'Share…') : null,
      h('a', { class: 'btn ghost', href: address, target: '_blank', rel: 'noopener noreferrer' }, 'Open it'),
      h('button', { class: 'btn ghost', type: 'button', onclick: back }, 'Done')));
}

// On the admin's Remove and Remove and hand over sheets (members.js, offboard.js, loaded when one opens): how many client
// links this person made. They stay open after the removal, until they end, and the person still has their addresses, so
// the admin may revoke them too (ticked: `after()`, once the person is removed, revokes each). Nothing shown when none.
export function departNote(T, mid, who) {
  const box = h('input', { type: 'checkbox', id: 'org-clink-depart' }), el = h('div', { class: 'org-clink-depart', hidden: true });
  let cids = [];
  const ready = list(T).then(r => {
    cids = (r.links || []).filter(l => l.mid === mid).map(l => l.cid);
    if (!cids.length) return;
    el.replaceChildren(h('p', null, `${who} made ${plural(cids.length, 'client link')}: they stay open until they end, and ${who} still has their addresses, so can still open them.`),
      h('div', { class: 'check' }, box, h('label', { for: 'org-clink-depart' }, `Revoke them too, once ${who} is removed`)));
    el.hidden = false;
  }).catch(() => {});
  return { el, ready, async after() { if (!box.checked) return 0; let n = 0; for (const cid of cids) { try { await revoke(T, cid); n++; } catch { /* (gone already: it ended, or its booking went) */ } } return n; } };
}
// What the admin is shown when a removal is done: how many of their links were revoked.
export const departSaid = n => (n ? `${plural(n, 'client link')} they made ${n === 1 ? 'is' : 'are'} revoked.` : '');

// The Team page's card: every live client link of the team for an admin; a member with Bookings sees their own.
export function card(el, T) {
  if (!mayMake(T)) { el.replaceChildren(); return () => {}; }
  css('people');
  let dead = false;
  const draw = async () => {
    let r; try { r = await list(T); } catch { if (!dead) el.replaceChildren(); return; }
    const links = await rows(T, r.links || []); if (dead) return;
    const titleOf = l => { const b = (store.db.bookings || []).find(x => x && roomOf(T, x) === l.room); return b ? b.title || 'A booking' : 'A booking not on this device'; };   // (a deleted or archived booking's links are gone with it: the server deletes them)
    const stale2 = [];
    el.replaceChildren(h('section', { class: 'card org-card org-clinks', 'aria-labelledby': 'org-clinks-h' },
      h('h2', { id: 'org-clinks-h' }, 'Client links'),
      h('p', { class: 'muted small' }, `Read-only pages of a booking for people outside the team, made from a booking’s page (Client links). ${T.me.role === 'admin' ? `${plural(links.length, 'live link')} of at most ${r.cap ? r.cap.perTeam : CLINK.perTeam}. As an admin you can revoke any.` : `${plural(links.length, 'live link')} made by you (your team’s admins see every link).`}`),
      links.length ? h('ul', { class: 'org-people-list org-clink-list' }, links.map(([l, m]) => { const li = row(T, l, m, draw); li.prepend(h('p', { class: 'org-clink-what' }, titleOf(l))); if (m) stale2.push([li, m]); return li; })) : null));
    for (const [li, m] of stale2) if (await stale(T, store.db, m).catch(() => false)) li.append(h('p', { class: 'muted small' }, 'The booking has changed since: Update now shows it as it is.'));
  };
  draw();
  return () => { dead = true; };
}
