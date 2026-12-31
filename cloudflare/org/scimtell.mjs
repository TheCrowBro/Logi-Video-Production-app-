// Vdex for Organisations, the server: how a team's admins hear what its staff list did (B6, Part C: scim.mjs). Notes on
// their Team page, lines in the activity log, and an email to the primary admin about what is left undone. None of it is
// needed for a lock-out to stand. An admin whom it is about is shown none of it: nobody learns from Vdex that their own
// provider has let them go. A provider may send hundreds of changes a minute, so each of these is bounded.
//
// These are methods of the Team object, called where the thing happens, in its own transaction. What was said, and when, is
// kept in one record, `scimSaid`:
//   gone, more     when an hour's first removal was noted, by name; and the `at` of the one note for all the others in it
//   waiting, back  when each was last noted
//   did            { <mid>: { told, back } }: when each was last a line of the activity log
//   added          { seq, at, n }: the hour's line for new people
//   due, n         when the next email about what is undone is to go, and how many went. Neither, once nothing is
//   lost           when the email that the token stopped is to go
import { FRAMES } from '../../js/org/proto.js';
import { now, limit, DAY } from './secrets.mjs';
import { scimNoticeMail } from './mail.mjs';

const HOUR = 3600e3, MAILS = 3, KEPT = 10, NAMED = 50; // emails about one lot of people; notes of the 20 there are; people a note is known to be about
const isNote = n => n.kind === 'scim';
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export const scimTellOps = {
  scimSaid() { return this.kv('scimSaid') || {}; },
  /* ---- notes: { kind: 'scim', what, mid?, at }, with the team's others ---- */
  // `what`: held, told (switched off, and not locked out), back, waiting, token. The hour's first held or told names them;
  // the rest of that hour share one note without a name, whose `at` stays, so a device raises it once. `about`: whom that
  // one is of, never sent; '' among them stands for more than are kept.
  scimNote(what, mid = '') {
    const t = now(), said = this.scimSaid(), recent = (k, ms) => !!said[k] && t - said[k] < ms; let about = null;
    if (what === 'waiting' || what === 'back') { if (recent(what, what === 'back' ? HOUR : DAY)) return; said[what] = t; if (mid) this.scimUnnote(mid); }
    const notes = this.kv('notes') || [];
    if (what === 'held' || what === 'told') {
      if (!recent('gone', HOUR)) { said.gone = t; delete said.more; }
      else {
        const more = said.more && notes.find(n => isNote(n) && n.about && n.at === said.more);
        if (more) { if (!more.about.includes(mid)) { if (more.about.length <= NAMED) more.about.push(more.about.length < NAMED ? mid : ''); if (what === 'told') more.what = what; this.scimNoted(notes, more); } return; }
        about = [mid]; mid = '';
      }
    }
    let at = t; while (notes.some(n => isNote(n) && n.at === at && (n.mid || '') === mid)) at++; // (a device knows a note by its kind, mid and at)
    if (about) said.more = at;
    const note = { kind: 'scim', what, ...(mid ? { mid } : {}), at, ...(about ? { about } : {}) }; notes.push(note); this.put('scimSaid', said);
    const ours = notes.filter(isNote), old = ours.slice(0, Math.max(0, ours.length - KEPT)); this.scimNoted(notes.filter(n => !old.includes(n)), note);
  },
  scimNoted(notes, note) { this.put('notes', notes.slice(-20)); this.changed(); (this.scimNews = this.scimNews || []).push(note); },
  // Nothing is left to do about them (`what`: only that one). → whether there was any such note
  scimUnnote(mid, what = '') {
    const notes = this.kv('notes') || [], is = n => isNote(n) && n.mid === mid && (!what || n.what === what);
    const left = notes.filter(n => !is(n)).map(n => (!what && isNote(n) && n.about && n.about.includes(mid) ? { ...n, about: n.about.filter(m => m !== mid) } : n)).filter(n => !n.about || n.about.length);
    if (JSON.stringify(left) === JSON.stringify(notes)) return false;
    this.put('notes', left.length ? left : null); return notes.some(is);
  },
  // The notes as an admin is given them (op_sync): none of the staff list's that is of them alone.
  scimNotesFor(notes, mid) { return notes.filter(n => scimShows(n, mid)).map(({ about, ...n }) => n); }, // eslint-disable-line no-unused-vars

  /* ---- the activity log: { k: 'scim', w, mid?, by?, n? } ---- */
  // `w`: held, told, back, lift (`by` an admin), token (made, by), off (the token: by an admin, or with nobody named as its
  // maker is one no more), added (`n` people: one line an hour). A provider can say told and back of someone over and over:
  // one line each an hour.
  scimLog(w, { mid, by } = {}) {
    if (w === 'told' || w === 'back') {
      const t = now(), said = this.scimSaid(), did = said.did || {}; if (own(did, mid) && t - (did[mid][w] || 0) < HOUR) return;
      for (const m of Object.keys(did)) if (!Object.values(did[m]).some(at => t - at < HOUR)) delete did[m];
      did[mid] = { ...(own(did, mid) ? did[mid] : {}), [w]: t }; this.put('scimSaid', { ...said, did });
    }
    this.actNote({ k: 'scim', w, ...(mid ? { mid } : {}), ...(by ? { by } : {}) });
  },
  scimAdded() {
    const t = now(), said = this.scimSaid(), a = said.added; this.actReady();
    if (a && t - a.at < HOUR && this.one('SELECT seq FROM act WHERE seq = ?', a.seq)) { a.n++; this.sql.exec('UPDATE act SET ev = ? WHERE seq = ?', JSON.stringify({ k: 'scim', w: 'added', n: a.n }), a.seq); } else {
      this.actNote({ k: 'scim', w: 'added', n: 1 }); const r = this.one('SELECT MAX(seq) AS s FROM act'); said.added = { seq: (r && r.s) || 0, at: t, n: 1 };
    }
    this.put('scimSaid', said);
  },

  /* ---- the email to the primary admin ---- */
  // How many need an admin still: { held, told }, told with those switched off before they were invited. Not the primary
  // admin themselves, whom the email goes to. `st`: the log's state, where it is not the one kept.
  scimPending(st = this.log()) {
    const held = this.kv('held') || {}, told = this.kv('told') || {}, at = new Map(), open = new Set(Object.keys(told).filter(m => !told[m].seen));
    for (const m of Object.keys(st.members)) if (st.members[m].state !== 'gone') at.set(st.members[m].ah, m);
    for (const r of this.all('SELECT mid, ah, uh FROM scim_users WHERE active = 0 AND quiet = 0')) for (const m of new Set([r.mid, at.get(r.ah), at.get(r.uh)])) if (m && !open.has(m) && this.scimLate(m, st)) open.add(m);
    open.delete(st.admin); return { held: Object.keys(held).filter(m => m !== st.admin).length, told: open.size };
  },
  // Someone needs an admin from now on: an hour is left for it, then the email goes, and again each day it is still so,
  // three times in all. Anyone who comes meanwhile is in the next.
  scimOwed() { const said = this.scimSaid(); if (said.due || said.n) return; said.due = now() + HOUR; this.put('scimSaid', said); this.scimWake(said.due); },
  // Something was dealt with: with nothing left, the next time is a first one again.
  scimDone(st) { const said = this.scimSaid(); if (!said.due && !said.n) return; const p = this.scimPending(st); if (p.held || p.told) return; delete said.due; delete said.n; this.put('scimSaid', said); },
  // The token stopped with the admin who made it: one email.
  scimStopped() { const t = now(); this.put('scimSaid', { ...this.scimSaid(), lost: t }); this.scimWake(t); },
  scimWake(at) { this.state.waitUntil(this.wake(Date.now() + Math.max(0, at - now()) + 1e3).catch(() => {})); },
  // The alarm's part. → when it is to look again, or null
  async scimTick(t) {
    const said = this.scimSaid(), mails = []; if (!said.due && !said.lost) return null;
    const known = !!this.kv('admin'); // (a primary admin who has only just taken over may have no address here yet: it is tried each day)
    if (said.due && t >= said.due) {
      const p = this.scimPending(); said.due = t + DAY;
      if (!p.held && !p.told) { delete said.due; delete said.n; } else if (known) { mails.push('scim-left'); said.n = (said.n || 0) + 1; if (said.n >= MAILS) delete said.due; }
    }
    if (said.lost && t >= said.lost) { if (known) { delete said.lost; mails.push('scim-token'); } else said.lost = t + DAY; } // (not sent if there is a new token by then: scimMail)
    this.put('scimSaid', said); // (before anything waits)
    for (const kind of mails) await this.mailAdmin(kind);
    return Math.min(said.due || Infinity, said.lost || Infinity);
  },
  // Its words as its turn comes, with how things stand then; null, and it is not sent, where it is no longer so.
  scimMail(kind) {
    const provider = (this.kv('scimSet') || {}).provider;
    if (kind === 'scim-token') return this.kv('scim') ? null : scimNoticeMail(kind, { provider });
    const p = this.scimPending(), said = this.scimSaid(); if (!p.held && !p.told) return null;
    if (said.due) this.put('scimSaid', { ...said, due: now() + DAY }); // (one that waits for a day with room for it, asked for anew each day: the next is a day after it goes)
    return scimNoticeMail(kind, { provider, ...p });
  },

  /* ---- the open Vdex of each admin ---- */
  scimGone(mid) { this.broadcast({ t: FRAMES.scimGone, mid }, a => a.admin && a.mid !== mid); },
  // The list changed: read it again; and with new notes, pull. A first sync is thousands of changes, so one frame stands for
  // a second or two of them. An admin whom all of it is about is sent nothing. `who`: whom this change is about, none for
  // anything else.
  scimSay(...who) {
    const one = who.join(); if (this.scimSoon) { this.scimSoon.add(one); return; }
    const about = this.scimSoon = new Set([one]);
    this.state.waitUntil(new Promise(r => setTimeout(r, limit('scimSayMs', 1500))).then(() => {
      const news = this.scimNews || []; this.scimSoon = this.scimNews = null; this.broadcast({ t: FRAMES.scimWaiting }, a => a.admin && ![...about].every(w => w.split(',').includes(a.mid)));
      if (news.length) this.broadcast({ t: FRAMES.sync, c: this.counter() }, a => a.admin && news.some(n => scimShows(n, a.mid)));
    }));
  },
};
const scimShows = (n, mid) => !isNote(n) || (n.mid !== mid && !(n.about && n.about.every(m => m === mid)));
