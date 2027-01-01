// The Team page (docs/organisations-design.md §15.4: track U2): a section of the team's drum, where Me stands in the
// person's own Vdex. Top to bottom: why this device is out of its team, if it is (the shell's note, with Check again);
// one banner, the most serious; then every section in one of seven twirl-downs, A to Z, as the sections in each are. A
// group is closed until it is opened, and this device remembers which are open (OPEN_KEY); what is in it is drawn, and
// fetched, the first time it opens, and its line says what waits in it either way. Each part is drawn again by itself
// when the team says it changed, so what is being typed in another part is never lost. js/org/shell.js loads this page by
// import() only while a team is open, and stands in for it while it cannot be fetched.
// To go to a section: reveal(id), by its data-section, or a group's data-group.
import { h, redrawKeeping, sheet, toast } from '../util.js';
import * as U from '../util.js';
import * as store from '../store.js';
import { icon } from '../icons.js';
import * as M from '../org/members.js';
import * as B from '../org/billing.js';
import { outNote, goneWhy, signedOut } from '../org/shell.js';
import { signedOutWhy } from '../org/api.js';
import { css, storeApp, STOPPED } from '../org/where.js';
import { ROOM_GENERAL } from '../org/proto.js';
import { levelRow } from '../org/smaller-ui.js';
import { guestsEnding } from '../org/log.js';
// unpressed (js/util.js) is newer than 1.6.0: a page started on an older build draws at once, as it did
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());

const teamOf = () => (window.vdexTeam && window.vdexTeam.team) || null;

// The groups open on this device: their ids (js/org/space.js takes it away with the team).
const OPEN_KEY = 'logi-team-open';
const opened = () => { try { const v = JSON.parse(localStorage.getItem(OPEN_KEY)); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } };
const remember = (id, on) => { const s = opened(); if (s.has(id) === on) return; if (on) s.add(id); else s.delete(id); try { localStorage.setItem(OPEN_KEY, JSON.stringify([...s])); } catch { /* for this visit */ } };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// reveal('devices'): the Team page with that section's group open, and the section on screen with the focus.
let goTo = null, wanted = '';
let keep = null;   // the section being kept on screen while the page settles, through a redraw too: { id, put, stop, last, end, timer }
export function reveal(id) { if (goTo) return goTo(id); wanted = id; if (window.logiGo) window.logiGo('team'); return true; }

export const team = {
  id: 'team', label: 'Team', icon: 'team',
  // line() → why changes made on this device cannot go to the team now ('' while they can), for the shell and the
  // other pages to show where a member would otherwise type (§12.7).
  line() { const T = teamOf(); return T ? B.closedLine(T) : ''; },
  render(root) {
    const V = window.vdexTeam, T = teamOf();
    if (!V || !T) { root.append(h('div', { class: 'page-head' }, h('h1', null, 'Team')), h('p', { class: 'muted' }, 'No team is open on this device.')); return null; }
    css('people'); css('shell');
    M.watch(T);
    const offs = [], parts = {};
    // A part of the page, drawn again by itself (the focus and anything typed in it are kept), and not under a press: a
    // sync or a billing answer must not take away the button being pressed (Save the name after typing a name).
    const part = (key, draw) => {
      const el = h('div', { class: 'org-part', 'data-part': key });
      const again = () => { if (el.isConnected) redrawKeeping(el, () => el.replaceChildren(...[draw()].flat(Infinity).filter(Boolean))); };
      parts[key] = () => unpressed(again);
      el.replaceChildren(...[draw()].flat(Infinity).filter(Boolean));
      return el;
    };
    const again = (...keys) => { for (const k of keys) if (parts[k]) parts[k](); paint(); };
    const all = () => again('head', 'out', 'banner', 'notices', 'members', 'devices', 'settings', 'leave', 'usage');
    const admin = () => T.can('admin');
    const outside = () => T.me.role === 'freelancer' || T.me.role === 'guest'; // (B2: they see what is shared with them, not the team's people)
    // A guest's access near its end (B2: js/org/guest-ends.js), fetched only then, for the admin who is asked about it:
    // its rows in Notices, and its sheet as the page opens.
    let ends = null;
    const endsRows = () => (ends ? ends.rows(T, () => again('notices', 'members')) : []);
    const lookEnds = (ask = false) => {
      if (!admin() || !guestsEnding(T.state, Date.now()).length) { if (ends) again('notices'); return; }
      const go = g => { const had = ends; ends = g; if (!had) again('notices'); if (ask && root.isConnected) g.remind(T, () => again('notices', 'members')); };
      if (ends) go(ends); else import('../org/guest-ends.js').then(go, e => console.warn('org:', e));
    };
    const youAre = () => (admin() ? 'You are its admin.' : T.me.role === 'guest' && (T.state.members[T.me.mid] || {}).until ? `You are a guest here until ${M.dateOf(T.state.members[T.me.mid].until)}.` : outside() ? `You are a ${T.me.role} here.` : 'You are a member.');

    const inside = () => !outside(), slot = (cls, fill) => { const el = h('div', { class: cls }); offs.push(fill(el)); return el; };
    const always = () => true, notGuest = () => T.me.role !== 'guest', stays = () => !admin() && !goneWhy() && !signedOut();
    const noticeRows = () => [...endsRows(), ...(ssoMod ? ssoMod.rows(T) : []), ...(M.lapseRows ? M.lapseRows(T, all) : [])];   // (B6, A4: when Enterprise has ended)
    const unread = room => (V.unread && V.unread(room)) || { n: 0 };
    // What a group's closed line is told by: fetched ahead of its cards only where the count needs it.
    let archMod = null, apprMod = null, owing = 0;
    const apprN = () => (apprMod && apprMod.waitingN ? apprMod.waitingN(T) : 0);
    const share = kind => { const u = T.usage(), of = Number(u.quota && u.quota[kind]) || 0; return of ? Number(u[kind]) / of : 0; };
    const full = (kind, name) => { const s = admin() ? share(kind) : 0; return s >= 1 ? [1, `${name} full`] : s >= 0.8 && [1, `${name} ${Math.floor(s * 100)}% full`]; };
    const PAY = ['deleted', 'last-week', 'read-only', 'over-seats', 'late', 'seats'];
    // The groups and their sections, both A to Z: [id, its drawing, name, what waits → [[how many, words]…], sections], and each
    // section [id, title, who sees it, draw]. A section or group nobody here may see is not shown; `now` marks one that is
    // drawn with the page even while its group is closed (its notices come from it, or only it knows whether it is offered).
    const GROUPS = [
      ['chat', 'chat', 'Chat & notices', () => { const u = unread(ROOM_GENERAL), n = (M.needs ? M.needs(T).notices : 0) + noticeRows().length; return [u.n && [u.n, plural(u.n, 'unread message') + (u.mention ? ', you were mentioned' : '')], n && [n, plural(n, 'notice')]]; }, [
        ['digest', 'Email summary', always, () => keepSlot(T, offs, () => import('../org/digest.js')), 'now'],
        ['general', 'General chat', always, () => slot('org-chat-slot', V.chatCard)],
        ['notices', 'Notices', always, () => part('notices', () => M.noticesCard(T, () => again('notices', 'devices', 'banner'), noticeRows()))]]],
      ['devices', 'devices', 'Devices & sign-in', () => { const n = M.needs ? M.needs(T).joins : 0; return [n && [n, plural(n, 'device') + ' waiting to be let in']]; }, [
        ['activity', 'Activity log', admin, () => keepSlot(T, offs, () => import('../org/activity.js'))],
        ['sso', 'Company sign-in', admin, () => ssoSlot(T, offs, again), 'now'],   // (B6)
        ['lock', 'Device lock', () => admin() || !!T.lock, () => lockSlot(T, offs)],   // (B5d: the rule, and how each device stands)
        ['devices', 'Devices', always, () => part('devices', () => M.devicesCard(T, all))],
        ['scim', 'Staff list', admin, () => scimSlot(T, offs, again), 'now']]],   // (B6: the one their provider keeps)
      ['files', 'files', 'Files & storage', () => { const n = archMod ? archMod.waiting() : 0; return [n && [n, plural(n, 'booking') + ' ready to archive'], full('files', 'Files'), full('text', 'Text')]; }, [
        ['archive', 'Archive', () => admin() || T.archived().length > 0, () => slot('org-arch-slot', V.archiveCard)],
        ['everything', 'Download everything', always, () => everythingCard(V)],
        ['keeping', 'Keeping', always, () => keepSlot(T, offs, () => import('../org/keeping.js'))],
        ['storage', 'Storage', always, () => keepSlot(T, offs, () => import('../org/storage.js'))],
        ['usage', 'Usage', always, () => part('usage', () => B.usageCard(T))]]],
      ['money', 'money', 'Money', () => [owing && [owing, plural(owing, 'expense claim') + ' to pay back']], [
        ['claims', 'Expense claims', notGuest, () => claimSlot(T, offs)],
        ['wishes', 'Gear wish list', () => inside() && T.can('gear'), () => wishSlot(T, offs)],
        ['numbers', 'Quote and invoice numbers', () => admin() && T.can('money'), () => numberSlot(T, offs)],
        ['rates', 'Rate cards', () => inside() && T.can('money'), () => rateSlot(T, offs)]]],
      ['people', 'people', 'People', () => { const n = inside() ? unread().departments || 0 : 0; return [n && [n, plural(n, 'unread message') + ' in departments']]; }, [
        ['availability', 'Availability', notGuest, () => availSlot(T, offs)],
        ['depts', 'Departments', inside, () => deptSlot(T, offs)],
        ['members', 'Members', inside, () => part('members', () => M.membersCard(T, all))]]],
      ['planning', 'planning', 'Planning & clients', () => { const n = apprN(), u = outside() ? unread().bookings || 0 : 0; return [n && [n, `${n} waiting for your approval`], u && [u, plural(u, 'unread message') + ' in shared bookings']]; }, [
        ['approvals', 'Approvals', () => notGuest() && (admin() || !!(apprMod && apprMod.inUse && apprMod.inUse(T))), () => apprSlot(T, offs)],
        ['clinks', 'Client links', () => inside() && T.can('bookings'), () => clinkSlot(T, offs)],   // (B5a)
        ['feed', 'My calendar feed', always, () => feedSlot(T, offs)],   // (B4c: everyone's own, a freelancer's and a guest's too)
        ['projects', 'Projects', () => T.can('bookings') || (T.shared ? T.shared() : []).some(b => b && b.project && b.project.id), () => projectSlot(T, offs)],
        ['reports', 'Reports', () => inside() && (admin() || T.can('bookings')), () => reportSlot(T, offs)],
        ['shared', 'Shared with you', outside, () => sharedSlot(T, offs)],
        ['templates', 'Templates', () => inside() && T.can('bookings'), () => templateSlot(T, offs)]]],
      ['team', 'settings', 'Your team', () => [admin() && PAY.includes(B.bannerKind(T)) && [1, 'The subscription needs attention']], [
        // (signed out, a Leave could not be sent: Account's note and the line offer Sign in again and Remove from this device)
        ['leave', 'Leave the team', stays, () => part('leave', () => (stays() ? leaveCard() : null))],
        // (out of the team, under the history alert or after it: the device cannot sign for the team, so the admin's
        // settings, every one of which signs, give way to a line that says why: §7.6, §11.7)
        ['settings', 'Team settings', admin, () => part('settings', () => { sessionOff(); return !admin() ? null : goneWhy() ? h('section', { class: 'card org-card', 'aria-labelledby': 'org-settings-h' }, h('h2', { id: 'org-settings-h' }, 'Team settings'), h('p', { class: 'org-out-line' }, M.outWords(T))) : settingsCard(T, all); })]]],
    ];
    const groups = GROUPS.map(([id, ico, name, needs, list]) => {
      const need = h('span', { class: 'twirl-sub org-need' }), sub = h('span', { class: 'twirl-sub' }), chip = h('span', { class: 'chip-n', 'aria-hidden': 'true' });
      const secs = list.map(([sid, title, may, draw, when]) => ({ sid, title, may, draw, when, el: h('div', { class: 'org-sec', 'data-section': sid }), done: false }));
      const el = h('details', { class: 'twirl org-group', id: 'team-g-' + id, 'data-group': id, open: opened().has(id), ontoggle: () => { if (!el.isConnected) return; remember(id, el.open); paint(); } },
        h('summary', { 'data-fk': 'team-g-' + id }, h('span', { class: 'twirl-ico', 'aria-hidden': 'true' }, icon(ico, 'key')), h('span', null, h('span', { class: 'twirl-name' }, name), need, sub), h('span', null, chip)),
        h('div', { class: 'twirl-body' }, secs.map(s => s.el)));
      const say = (at, words) => { if (at.textContent !== words) at.textContent = words; };
      const show = () => {
        for (const s of secs) { s.el.hidden = !s.may(); if (!s.done && !s.el.hidden && (el.open || s.when)) { s.done = true; const card = s.draw(); s.el.append(card); if (s.when) { const ob = new MutationObserver(paint); ob.observe(card, { childList: true, subtree: s.sid === 'digest', attributeFilter: ['hidden'] }); offs.push(() => ob.disconnect()); } } }
        const seen = secs.filter(s => !s.el.hidden), waits = seen.length ? needs().filter(Boolean) : [];
        el.hidden = !seen.length;
        say(sub, seen.filter(s => !(s.when && (storeApp() || s.sid === 'digest') && !s.el.querySelector('.card:not([hidden])'))).map(s => s.title).join(', '));   // (a store app may show no card for company sign-in and the staff list; the email summary is not always offered)
        say(need, waits.map(w => w[1]).join(' · ')); say(chip, waits.length ? String(waits.reduce((n, w) => n + w[0], 0)) : '');
      };
      return { id, el, secs, show };
    });
    let ready = false;
    const paint = () => unpressed(() => { if (ready && !left) for (const g of groups) g.show(); });
    let left = false;
    offs.push(() => { left = true; if (goTo === go) goTo = null; }, () => sessionOff());
    root.append(
      part('head', () => [h('div', { class: 'page-head org-head' }, h('div', null, h('h1', { tabindex: '-1' }, T.name || 'Your team'), h('p', { class: 'muted small' }, youAre()))), M.nameOffer ? M.nameOffer(T, () => again('head', 'members')) : null]),
      part('out', () => outPart(T)),
      part('banner', () => B.banner(T)),
      ...groups.map(g => g.el));
    ready = true; for (const g of groups) g.show();

    // Goes to a section (or a group): its group opens, and it is put on screen again as what is above it arrives, unless
    // the person has moved on.
    const go = (id, again, resumed) => {
      const g = groups.find(x => x.id === id && !x.secs.some(s => s.sid === id)) || groups.find(x => x.secs.some(s => s.sid === id)), s = g && g.secs.find(x => x.sid === id);
      // (whether Approvals is in use is known once its file is here: a favourite pressed on another page asks as this one is drawn)
      if (id === 'approvals' && s && s.el.hidden && !again && notGuest()) return import('../org/approvals.js').then(async m => { await m.refresh(T); apprMod = m; if (left) return true; g.show(); return go(id, true, resumed); });
      if (!g || g.el.hidden || (s && s.el.hidden)) return false;
      g.el.open = true; g.show();
      const at = s ? s.el : g.el, to = s ? s.el : g.el.querySelector('summary'); if (s) s.el.tabIndex = -1;
      if (keep && !resumed) keep.stop();
      const k = resumed || { id, end: Date.now() + 8000 }, now = () => at.scrollIntoView({ block: 'start' });
      k.last = Date.now(); k.put = now;
      if (!resumed) {
        const evs = ['pointerdown', 'keydown', 'wheel'];
        k.stop = () => { clearInterval(k.timer); for (const e of evs) removeEventListener(e, k.stop, true); if (keep === k) keep = null; };
        for (const e of evs) addEventListener(e, k.stop, true);
        // until nothing of the page has changed its height for a second (at most eight in all), or another page is shown
        k.timer = setInterval(() => { if (window.logiPage && window.logiPage() !== 'team') return k.stop(); k.put(); if (Date.now() - k.last > 1000 || Date.now() > k.end) k.stop(); }, 250);
        keep = k;
      }
      if (window.ResizeObserver) { const ob = new ResizeObserver(() => { if (keep !== k || left) return ob.disconnect(); k.last = Date.now(); now(); }); ob.observe(root); offs.push(() => ob.disconnect()); }
      now(); if (!resumed) to.focus({ preventScroll: true });
      return true;
    };
    if (keep && !wanted) { const k = keep; setTimeout(() => { if (!left && keep === k) go(k.id, false, k); }, 0); } // (drawn again while a section was being kept in place)
    goTo = go; if (wanted) { const id = wanted; wanted = ''; setTimeout(() => { if (!left) go(id); }, 50); }

    // What the Availability and Expense claims cards do unseen as they are drawn, done with their groups closed too: this
    // person's days and claims sealed again for whoever may read them now (js/org/avail.js, claims.js reseal).
    let sealed = false;
    const seal = async () => {
      const has = id => !!root.querySelector(`[data-section=${id}] > *`);
      try {
        if (!sealed && !has('availability') && (admin() || (T.db.availability || []).length)) { const A = await import('../org/avail.js'); if (left) return; sealed = T.apprReady; if (admin()) await A.repair(T); await A.reseal(T); }
        if (!left && !has('claims') && (T.db.claims || []).length) { const C = await import('../org/claims.js'); if (!left) await C.reseal(T); }
      } catch (e) { console.warn('org:', e); }
    };
    // The counts that need a module of their own, or claims opened.
    let countT = 0;
    const count = () => { clearTimeout(countT); countT = setTimeout(async () => {
      try {
        if (notGuest()) { await seal(); apprMod = apprMod || await import('../org/approvals.js'); await apprMod.refresh(T); }
        let n = 0; if (inside() && T.can('money') && (T.db.claims || []).length) { const C = await import('../org/claims.js'); n = C.owed(await C.readable(T)).reduce((k, g) => k + g.items.length, 0); }
        owing = n;
      } catch (e) { console.warn('org:', e); }
      paint();
    }, 60); };
    offs.push(() => clearTimeout(countT), T.on('unread', paint), T.on('sync', count), T.on('change', count)); count();
    import('../org/archive.js').then(m => { archMod = m; paint(); }).catch(() => { /* the archive's own place says so */ });

    offs.push(
      T.on('notice', () => again('notices', 'devices', 'banner')),
      T.on('conflict', () => again('notices')),
      T.on('refused', () => again('notices')),
      T.on('alert', all),   // (what may be pressed follows whether this device is in its team)
      T.on('gone', all),
      T.on('sync', () => again('usage', 'banner', 'devices')),
      T.on('change', e => { if (e && e.log) all(); else if (e && e.rids && e.rids.length) again('head', 'members', 'devices', 'notices'); }),
      B.follow(T, () => again('banner', 'settings', 'usage', 'notices')));
    // signed out, or signed in again (js/org/shell.js says so with this event): the Leave follows
    const signed = () => again('leave');
    addEventListener('org-change', signed); offs.push(() => removeEventListener('org-change', signed));
    // The last week (§12.7): a sheet as the page opens, once a visit.
    setTimeout(() => { if (root.isConnected) B.lastWeekSheet(T); }, 0);
    offs.push(T.on('sync', () => lookEnds()), T.on('change', e => { if (e && e.log) lookEnds(); }));
    setTimeout(() => lookEnds(true), 0);
    return () => { for (const off of offs) { try { if (typeof off === 'function') off(); } catch { /* gone */ } } };
  },
};

// A freelancer's or guest's bookings (B2: js/org/roles-ui.js), fetched only for them.
function sharedSlot(T, offs) {
  const el = h('div', { class: 'org-shared-slot' });
  import('../org/roles-ui.js').then(R => { offs.push(R.sharedCard(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Storage, keeping, the email summary and the activity log (B1: js/org/storage.js, keeping.js, digest.js; B2:
// activity.js), each fetched only when its group is opened.
function keepSlot(T, offs, load) {
  const el = h('div', { class: 'org-keep-slot' });
  load().then(k => { offs.push(k.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

function everythingCard(V) {
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-everything-h' }, h('h2', { id: 'org-everything-h' }, 'Download everything'),
    h('p', { class: 'muted small' }, 'One file with everything of the team that you can see: bookings, chats and their files. It is the team’s backup: keep it somewhere safe.'),
    h('div', { class: 'actions' }, V.everythingButton()));
}
function leaveCard() {
  return h('section', { class: 'card org-card', 'aria-labelledby': 'org-leave-h' }, h('h2', { id: 'org-leave-h' }, 'Leave the team'),
    h('p', { class: 'muted small' }, 'Leaving takes the team’s bookings and chats off this device. Your own Vdex is not touched.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => import('../org/account.js').then(a => a.leave(window.vdexTeam)).catch(() => toast('Leaving could not be opened. Check the connection and try again.')) }, 'Leave team…')));
}

// Departments (B2, idea 8: js/org/depts.js), fetched only when its group opens.
function deptSlot(T, offs) {
  const el = h('div', { class: 'org-dept-slot', 'data-part': 'depts' });
  import('../org/depts.js').then(d => { offs.push(d.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Reports (B3, ideas 22 and 6: js/org/reports.js), fetched only when its group opens; each report only when opened.
function reportSlot(T, offs) {
  const el = h('div', { class: 'org-report-slot', 'data-part': 'reports' });
  import('../org/reports.js').then(r => { offs.push(r.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Projects (B4a, idea 5: js/org/projects.js), fetched only when its group opens. A freelancer's or guest's card shows
// only the projects of the bookings shared with them (and nothing when there are none).
function projectSlot(T, offs) {
  const el = h('div', { class: 'org-proj-slot', 'data-part': 'projects' });
  import('../org/projects.js').then(p => { offs.push(p.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// The team's templates (B4a, idea 13: js/org/templates.js), fetched only when its group opens; nothing for a
// device that holds no Bookings.
function templateSlot(T, offs) {
  const el = h('div', { class: 'org-tpl-slot', 'data-part': 'templates' });
  import('../org/templates.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Availability (B4b, idea 2: js/org/avail-ui.js), fetched only when its group opens; not for a guest. Drawn at once when
// it is here already: a day's open menu stays while the page is drawn again under it.
let avail = null;
function availSlot(T, offs) {
  const el = h('div', { class: 'org-av-slot', 'data-part': 'availability' });
  if (T.me.role !== 'guest' && avail) offs.push(avail.card(el, T));
  else if (T.me.role !== 'guest') import('../org/avail-ui.js').then(p => { avail = p; offs.push(p.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Approvals (B4b, idea 3: js/org/approvals.js): the requests waiting for this member, theirs, and (an admin) what needs
// approval. Fetched only when its group opens; not for a guest.
function apprSlot(T, offs) {
  const el = h('div', { class: 'org-appr-slot', 'data-part': 'approvals' });
  if (T.me.role !== 'guest') import('../org/approvals.js').then(p => { offs.push(p.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Expense claims (Team Budget: js/org/claims.js), fetched only when its group opens; not for a guest.
function claimSlot(T, offs) {
  const el = h('div', { class: 'org-claim-slot', 'data-part': 'claims' });
  if (T.me.role !== 'guest') import('../org/claims.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// The team's gear wish list (Team Budget: js/org/wishes.js), fetched only when its group opens; with Equipment.
function wishSlot(T, offs) {
  const el = h('div', { class: 'org-wish-slot', 'data-part': 'wishes' });
  if (T.can('gear')) import('../org/wishes.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Rate cards (B4c, idea 7: js/org/rates-ui.js), fetched only when its group opens; the card shows nothing on a device
// that holds no Money.
function rateSlot(T, offs) {
  const el = h('div', { class: 'org-rate-slot', 'data-part': 'rates' });
  import('../org/rates-ui.js').then(r => { offs.push(r.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Quote and invoice numbers (B4c, idea 7: js/org/numbers.js), fetched only when its group opens; shown to admins with
// Money.
function numberSlot(T, offs) {
  const el = h('div', { class: 'org-num-slot', 'data-part': 'numbers' });
  import('../org/numbers.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Client links (B5a, idea 18: js/org/clinks-ui.js), fetched only when its group opens; admins and members with
// Bookings: every live link of the team.
function clinkSlot(T, offs) {
  const el = h('div', { class: 'org-clink-slot', 'data-part': 'clinks' });
  import('../org/clinks-ui.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// My calendar feed (B4c, idea 17: js/org/feed.js), fetched only when its group opens; everyone's own, off until they
// turn it on.
function feedSlot(T, offs) {
  const el = h('div', { class: 'org-feed-slot', 'data-part': 'feed' });
  import('../org/feed.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// The device lock rule (B5d, idea 11: js/org/devlock-admin.js), fetched only when its group opens; an admin sets it,
// and sees how each device stands.
function lockSlot(T, offs) {
  const el = h('div', { class: 'org-lock-slot', 'data-part': 'device-lock' });
  import('../org/devlock-admin.js').then(m => { offs.push(m.card(el, T)); }).catch(e => console.warn('org:', e));
  return el;
}

// Why this device is out of its team, if it is: the history alert's own reason first, then the shell's note (with
// Check again and Remove from this device). Nothing else of the team's state is drawn twice.
function outPart(T) {
  const why = goneWhy(); if (!why) return null;
  const note = outNote(); if (!note) return null;
  const reason = why === 'alert' && T._ && T._.alert ? h('p', { class: 'org-alert-why' }, M.alertWords(T._.alert.why)) : null;
  if (reason) note.insertBefore(reason, note.children[1] || null);
  return h('section', { class: 'card org-card org-out-card', role: 'alert' }, note);
}

function openSettings(title) { return import('./settings.js').then(m => m.openSettingsSection(title)).catch(() => toast('Settings could not be opened. Check the connection and try again.')); }

// The sending defaults (js/org/send-defaults.js), fetched the first time Team settings draws; drawn at once after that.
let sendMod = null;
function sendSlot(T, redraw) {
  const el = h('div', { class: 'org-send-slot' });
  if (sendMod) el.append(sendMod.row(T, redraw));
  else import('../org/send-defaults.js').then(m => { sendMod = m; el.replaceChildren(m.row(T, redraw)); }).catch(e => console.warn('org:', e));
  return el;
}

// How often everyone signs in again (B6, A3: js/org/session-ui.js), fetched when Team settings draws.
// Drawn anew with that part, so the one before is stopped first (sessionOff()).
let sessionOff = () => {};
function sessionSlot(T) {
  const el = h('div', { class: 'org-session-slot', 'data-part': 'session' }); let on = true, off = null;
  sessionOff = () => { on = false; if (off) off(); off = null; };
  import('../org/session-ui.js').then(m => { if (on) off = m.card(el, T); }).catch(e => console.warn('org:', e));
  return el;
}

// Company sign-in and the staff list (B6: js/org/sso.js, scim.js), each fetched as the Team page opens, for an
// admin. The page is drawn again with every change that arrives, from anybody in the team; these cards are not: each goes
// into the new page as it stands, so what is half typed, an open part and a sheet over it last as long as the visit. It
// stops once a page has gone and none has taken it on. `start(k, module)` draws it into k.el → how to stop it.
let ssoMod = null; const kept = new Map();
const outOf = (T, what) => (goneWhy() ? M.outWords(T) : signedOut() ? signedOutWhy() === 'held' ? STOPPED(T.name) : `This device is signed out of the team. Sign in again to ${what}.` : '');
function keptSlot(T, offs, again, key, load, start) {
  const slot = () => h('div', { class: `org-${key}-slot`, 'data-part': key });
  if (!T.can('admin')) return slot();
  let k = kept.get(key); if (k && k.T !== T) k = null;
  if (!k) {
    k = { T, el: slot(), on: true, off: null, again, stop: 0 }; kept.set(key, k);
    load().then(m => { if (k.on) k.off = start(k, m); }).catch(e => { k.on = false; if (kept.get(key) === k) kept.delete(key); console.warn('org:', e); });
  }
  clearTimeout(k.stop); k.again = again;
  offs.push(() => { k.stop = setTimeout(() => { k.on = false; if (k.off) k.off(); if (kept.get(key) === k) kept.delete(key); }, 0); });
  return k.el;
}
const ssoSlot = (T, offs, again) => keptSlot(T, offs, again, 'sso', () => import('../org/sso.js'), (k, m) => { ssoMod = m; return m.card(k.el, T, { out: () => outOf(T, 'change company sign-in'), changed: () => k.again('notices'), settled: () => k.again('settings') }); });
const scimSlot = (T, offs, again) => keptSlot(T, offs, again, 'scim', () => import('../org/scim.js'), (k, m) => m.card(k.el, T, { out: () => outOf(T, 'see the staff list'), changed: () => k.again('notices', 'members', 'devices', 'banner'), settled: () => k.again('settings', 'notices') }));

// Team settings, the admin's (§15.4 point 8).
function settingsCard(T, redraw) {
  const nameBox = h('input', { id: 'org-team-name', type: 'text', maxLength: 80, value: T.name || '', autocomplete: 'off' });
  const save = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
    const v = nameBox.value.trim(); if (!v) { toast('Type a name for the team.'); nameBox.focus(); return; }
    if (v === T.name) return;
    if (!T.gate()) return;
    try { await T.admin.rename(v); toast('The team’s name is changed.'); redraw(); } catch (e) { toast(M.say(e, { team: T })); }
  } }, 'Save the name');
  const link = (label, title) => h('button', { class: 'btn ghost', type: 'button', onclick: () => openSettings(title) }, label);
  // (B6: a new recovery key and deleting the team are the primary admin's alone; another admin is told whose they are)
  const primary = T.primary() === T.me.mid, pm = primary ? null : T.member(T.primary()) || {}, primaryName = primary ? '' : pm.name || pm.email || 'the primary admin';
  return h('section', { class: 'card org-card org-settings', 'aria-labelledby': 'org-settings-h' },
    h('h2', { id: 'org-settings-h' }, 'Team settings'),
    h('div', { class: 'field wide' }, h('label', { for: 'org-team-name' }, 'The team’s name'), nameBox), h('div', { class: 'actions' }, save),
    h('h3', null, 'For documents'),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => profileSheet(T) }, 'Business details'), link('Quotes, invoices and the price list', 'Quotes & invoices'), link('Project templates', 'Project templates'), link('Checklists', 'Workflow templates')),
    h('h3', null, 'New devices'),
    M.strictRow(T, redraw),
    h('h3', null, 'Photos and files'),
    levelRow(T, redraw),
    h('h3', null, 'Sending defaults'),
    sendSlot(T, redraw),
    h('h3', null, 'Sign-in'),
    sessionSlot(T),
    h('h3', null, 'Recovery key'),
    primary ? [
      h('p', { class: 'muted small' }, 'The recovery key brings back the admin’s rights if every device you use the team on is lost. Make a new one if the old one may have been seen, or is lost.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => M.recoverySheet(T) }, 'Make a new recovery key'))]
      : h('p', { class: 'muted small', 'data-primary-only': 'recovery' }, `Only the primary admin (${primaryName}) can make a new recovery key.`),
    h('h3', null, 'Subscription'),
    B.subscriptionCard(T, redraw),
    h('h3', null, 'Delete this team'),
    primary ? [
      h('p', { class: 'muted small' }, storeApp() ? 'Deletes the team from Vdex’s server for everyone in it.' : 'Deletes the team from Vdex’s server for everyone in it, and cancels its subscriptions.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: () => B.deleteSheet(T) }, 'Delete this team'))]
      : h('p', { class: 'muted small', 'data-primary-only': 'end' }, `Only the primary admin (${primaryName}) can delete the team.`));
}

// The team's business details, which its quotes and invoices carry (team:profile, the admin's).
const PROFILE = [['business', 'Business name', 'text'], ['name', 'Contact name', 'text'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'], ['website', 'Website', 'url'], ['location', 'Address or town', 'text']];
function profileSheet(T) {
  const p = (store.db && store.db.profile) || {}, boxes = {};
  const fields = PROFILE.map(([k, label, type]) => { boxes[k] = h('input', { id: 'org-profile-' + k, type, value: p[k] || '', autocomplete: 'off', maxLength: 200 }); return h('div', { class: 'field wide' }, h('label', { for: 'org-profile-' + k }, label), boxes[k]); });
  const s = sheet('Business details', h('div', { class: 'stack org-people' },
    h('p', { class: 'muted small' }, 'The team’s quotes and invoices carry these. Only you, the admin, can change them.'),
    fields,
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => {
        if (!T.gate()) return;
        const v = Object.fromEntries(PROFILE.map(([k]) => [k, boxes[k].value.trim()]));
        store.update(d => { d.profile = { ...(d.profile || {}), ...v, updatedAt: Date.now() }; });
        toast('The business details are saved.'); s.close();
      } }, 'Save'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => s.close() }, 'Cancel'))), { dismissOnBackdrop: false });
  boxes.business.focus();
  return s;
}
