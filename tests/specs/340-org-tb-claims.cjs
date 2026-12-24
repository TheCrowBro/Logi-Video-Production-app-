// Vdex for Organisations, Team Budget: expense claims (track tb2; docs/organisations-design.md §15.17). A member without
// Money, and a freelancer in the team's chat, claim back what they paid, with receipt photos shrunk on the device; only
// the claimant and the Money holders read what and how much (a box for each of their devices); a claim's id is its
// claimant's, so no one else writes it; approval (approve.more 'claim') by one who holds Money; an admin marks it paid;
// the claimant's signature shows a changed amount; a Money holder who loses Money is sealed out of the next version;
// nothing is written until every device reads it (TB_READS). Real devices against the Worker.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const until = async (fn, ms = 25000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => false); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 150)); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team); await O.settle(); });
async function joinAs(org, a, d, email, more) {
  await B.rolesReady(a);   // (a role is given only then)
  const inv = await a.page.evaluate(([e, m]) => O.team.admin.invite({ email: e, name: 'TEAM-SECRET ' + e.split('@')[0], pages: [], ...m }), [email, more]);
  const s = await B.signIn(org, d, email, 'join'), i = s.invitations.find(x => x.mid === inv.mid) || {};
  await d.page.evaluate(async ([tid, mid]) => { const r = await O.space.join({ tid, mid }); O.team = typeof r === 'string' ? await O.space.join.wait() : r; O.space.show(true); await O.settle(); }, [i.tid, i.mid]);
  return inv.mid;
}
// What a device reads of every claim: { id: 'what|amount|photos' } or null where it cannot open it.
const reads = d => d.page.evaluate(async () => { const out = {}; for (const r of O.C.list()) { const g = await O.C.openClaim(O.team, r); out[r.id] = g ? g.c.what + '|' + g.c.amount + '|' + (g.c.photos || []).length : null; } return out; });
const PHOTO = () => { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 64, 40); return c.toDataURL('image/jpeg', 0.8); };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser), m = await B.device(browser), f = await B.device(browser);
    await B.startTeam(org, a, 'ada.clm@example.com');
    const bm = await B.joinTeam(org, a, b, 'bea.clm@example.com', ['bookings']);
    const cm = await B.joinTeam(org, a, c, 'cy.clm@example.com', ['bookings']);
    const mm = await B.joinTeam(org, a, m, 'mo.clm@example.com', ['bookings', 'money']);
    const fm = await joinAs(org, a, f, 'fred.clm@example.com', { role: 'freelancer', chat: true });
    for (const d of [a, b, c, m, f]) await d.page.evaluate(async () => { O.C = await import('./js/org/claims.js'); O.P = await import('./js/org/approvals.js'); O.proto = await import('./js/org/proto.js'); });
    const ready = await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady; }));
    const levels = await a.page.evaluate(() => [...O.team._.devs.values()].map(v => v.reads));
    ok('every device says it reads Team Budget (reads 7, TB_READS): the team is ready for claims', ready === true && levels.length >= 4 && levels.every(r => r >= 7), levels);

    /* ---- shrinking a receipt ---- */
    const small = await b.page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d');
      for (let i = 0; i < 4000; i += 7) { g.fillStyle = `hsl(${i % 360},70%,50%)`; g.fillRect(i, (i * 13) % 3000, 9, 300); }
      const blob = await new Promise(r => c.toBlob(r, 'image/png')), url = await O.C.shrink(new File([blob], 'r.png', { type: 'image/png' }));
      const img = new Image(); img.src = url; await img.decode();
      return { bytes: Math.ceil((url.length - url.indexOf(',') - 1) * 3 / 4), w: img.width, h: img.height, max: O.proto.TB.photoBytes, jpeg: url.startsWith('data:image/jpeg') };
    });
    ok('a receipt photo is shrunk on the device: a JPEG at most 1200 pixels on its long side and within its size', small.jpeg && Math.max(small.w, small.h) <= 1200 && small.bytes <= small.max, small);

    /* ---- a member without Money claims ---- */
    const made = await b.page.evaluate(async p => { const r = await O.C.make(O.team, { what: 'TEAM-SECRET taxi to the venue', cat: 'Travel & mileage', date: '2030-05-02', amount: '42.50', currency: '£', photos: [p] }); await O.settle(); return { id: r.id, keys: Object.keys(r), left: O.team.pending().n, ct: r.ct.length }; }, await b.page.evaluate(PHOTO));
    ok('a member without Money claims an expense: sent, its id begins with their member id', made.id.startsWith(bm + '.') && made.left === 0, made);
    ok('…the record holds who and when, the sealed text and its boxes, nothing more', made.keys.sort().join() === 'at,box,by,ct,id,mid,updatedAt', made.keys);
    const CID = made.id;
    for (const d of [a, c, m, f]) await pull(d);
    const rA = await until(async () => { await pull(a); const r = await reads(a); return r[CID] ? r : null; }), rM = await reads(m), rC = await reads(c), rF = await reads(f), rB = await reads(b);
    ok('the claimant reads their claim, its photo too', rB[CID] === 'TEAM-SECRET taxi to the venue|42.5|1', rB);
    ok('…the admin and the member with Money read it', !!rA && rA[CID] === rB[CID] && rM[CID] === rB[CID], { rA, rM });
    ok('…another member without Money, and a freelancer, cannot open it', CID in rC && rC[CID] === null && CID in rF && rF[CID] === null, { rC, rF });
    const plainC = await c.page.evaluate(id => JSON.stringify(O.store.db.claims.find(r => r.id === id)), CID);
    ok('…what they hold of it says neither what it was for nor how much', !/taxi|42\.5|TEAM-SECRET/.test(plainC), plainC.slice(0, 300));

    /* ---- a claim with its most receipts, each at the largest size a shrunk one may be ---- */
    const big = await b.page.evaluate(async () => {
      const T = O.proto.TB, pics = []; for (let k = 0; k < T.photos; k++) { const u = new Uint8Array(T.photoBytes); for (let i = 0; i < u.length; i += 65536) crypto.getRandomValues(u.subarray(i, Math.min(u.length, i + 65536))); u[0] = 0xff; u[1] = 0xd8; let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); pics.push('data:image/jpeg;base64,' + btoa(s)); }
      const sh = await import('./js/org/shape.js');
      try { const r = await O.C.make(O.team, { what: 'TEAM-SECRET three big receipts', amount: 7, currency: '£', photos: pics }); await O.settle(); const g = await O.C.openClaim(O.team, r); return { id: r.id, ct: r.ct.length, shape: sh.check('claim', r).ok, left: O.team.pending().n, same: !!g && g.c.photos.length === T.photos && g.c.photos.every((p, i) => p === pics[i]), signed: !!g && await O.C.signedOk(O.team, r, g), hash: pics.map(p => p.length).join() }; } catch (e) { return { err: e.message }; }
    });
    ok('a claim with ' + 3 + ' receipts, each at the largest a shrunk receipt may be: fits its record and is sent', !!big.id && big.shape === true && big.left === 0, big);
    ok('…its receipts come back as they were, and its signature checks', big.same === true && big.signed === true, big);
    const bigA = await until(async () => { await pull(a); const r = await reads(a); return big.id && r[big.id] ? r[big.id] : null; });
    ok('…the admin reads it with its receipts', bigA === 'TEAM-SECRET three big receipts|7|3', bigA);
    const tooBig = await b.page.evaluate(async () => { const s = 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil((O.proto.TB.photoBytes + 10) / 3) * 4); try { await O.C.make(O.team, { what: 'x', amount: 1, photos: [s] }); return 'made'; } catch (e) { return e.message; } });
    ok('…a receipt larger than a shrunk one may be is refused, with words', /too large/.test(tooBig), tooBig);
    await b.page.evaluate(async id => { O.store.update(d => { d.claims = d.claims.filter(r => r.id !== id); }); await O.settle(); }, big.id);

    /* ---- nobody else writes it ---- */
    const back = await c.page.evaluate(async ([id, bm]) => { O.store.update(d => { d.claims.push({ id: bm + '.forged', mid: bm, at: Date.now(), ct: 'x', box: {}, by: bm, updatedAt: Date.now() }); const r = d.claims.find(x => x.id === id); if (r) r.at = 1; }); await O.settle(); return { forged: O.store.db.claims.some(r => r.id === bm + '.forged'), at: O.store.db.claims.find(r => r.id === id).at }; }, [CID, bm]);
    ok('a member who writes a claim in someone else\'s name, or changes theirs, on the page: put back', back.forged === false && back.at !== 1, back);
    const raw = await c.page.evaluate(async ([id]) => {
      const x = O.team._, rid = 'claim:' + id, k = x.ridKey.get(rid), row = x.rows.get(k), body = { ...row.body, at: 2 };
      x.local.set(rid, { body, text: x.sync.text('claim', body), base: { ver: row.ver, body: row.body }, at: Date.now() });
      await O.outbox.record(O.team, rid); await new Promise(r => setTimeout(r, 1500)); const it = [...x.items.values()].find(i => i.rid === rid); return { was: row.ver, now: x.rows.get(k).ver, err: it && it.error, left: O.team.pending().n };
    }, [CID]);
    const seen = await until(async () => { await pull(a); return a.page.evaluate(([id, was]) => { const x = O.team._, k = x.ridKey.get('claim:' + id), row = x.rows.get(k); return row && row.ver > was ? { ok: row.ok, why: row.bad && row.bad.why, at: (O.store.db.claims.find(r => r.id === id) || {}).at, by: row.by } : null; }, [CID, raw.was]); });
    const aDid = await a.page.evaluate(() => O.team.me.did), bDids = await b.page.evaluate(() => O.team.members().find(p => p.mid === O.team.me.mid).devices.map(d => d.did));
    ok('…written anyway past the page: the server takes it, but no device takes it as the claim (refused as writer, or already written back as it was by the claimant\'s or the admin\'s device)', raw.now > raw.was && !!seen && seen.at !== 2 && (seen.ok === false ? seen.why === 'writer' : [...bDids, aDid].includes(seen.by)), { raw, seen, bDids, aDid });

    /* ---- approval by one who holds Money ---- */
    await a.page.evaluate(async () => { await O.team.admin.approve({ who: 'admin', what: [], more: ['claim'] }); await O.settle(); });
    for (const d of [b, c, m]) await pull(d);
    const asked = await b.page.evaluate(async () => { const r = await O.C.make(O.team, { what: 'TEAM-SECRET gaffer tape', cat: 'Gear', amount: 18, currency: '£' }); await O.settle(); const ap = O.store.db.approvals.find(x => x.ref === r.id); await O.P.refresh(O.team); return { id: r.id, ap: ap && { what: ap.what, ref: ap.ref, keys: Object.keys(ap).sort().join() }, st: ap && O.P.stateNow(ap.id), words: JSON.stringify(ap) }; });
    ok('with claims needing approval, a claim asks for it: a request naming the claim, waiting', !!asked.ap && asked.ap.what === 'claim' && asked.ap.ref === asked.id && asked.st === 'waiting', asked);
    ok('…the request names no amount and nothing of what it was for', !/gaffer|[:\[,]"?18(\.0+)?"?[,}\]]|TEAM-SECRET g/.test(asked.words), asked.words);
    const A2 = asked.id;
    const noAsk = await b.page.evaluate(async () => {
      const was = Object.getOwnPropertyDescriptor(O.team, 'apprReady'); Object.defineProperty(O.team, 'apprReady', { value: false, configurable: true });   // (its ask fails after the claim is written: a sync error, a closed tab, a changed page)
      let err = ''; try { await O.C.make(O.team, { what: 'TEAM-SECRET unasked', amount: 3, currency: '£' }); } catch (e) { err = e.message; }
      Object.defineProperty(O.team, 'apprReady', was); await O.settle();
      let id = null; for (const x of O.C.list()) { const g = await O.C.openClaim(O.team, x); if (g && g.c.what === 'TEAM-SECRET unasked') id = x.id; }
      return { id, err, asked: O.store.db.approvals.some(a => a.ref === id) };
    });
    const unasked = await until(async () => { await pull(a); return a.page.evaluate(async id => { const rows = await O.C.readable(O.team), r = rows.find(x => x.rec.id === id); return r ? { state: r.state, owed: O.C.owed(rows).some(g => g.items.some(i => i.rec.id === id)), rule: JSON.stringify(((O.team._.local.get('team:main') || {}).body || O.team._.rows.get(O.team._.ridKey.get('team:main')).body).approve) } : null; }, noAsk.id); });
    ok('a claim whose request was never asked, under a rule that needs one, is not owed back: it needs approval', !!unasked && unasked.state === 'unasked' && unasked.owed === false, { noAsk, unasked });
    const askedLate = await b.page.evaluate(async id => { const rows = await O.C.readable(O.team), r = rows.find(x => x.rec.id === id); const before = r && r.state; await O.C.askFor(O.team, id); await O.settle(); const after = (await O.C.readable(O.team)).find(x => x.rec.id === id).state; const ap = O.store.db.approvals.find(x => x.ref === id); await O.P.decide(O.team, ap, 'withdraw'); O.store.update(d => { d.claims = d.claims.filter(x => x.id !== id); }); await O.settle(); return { before, after }; }, noAsk.id);
    ok('…its claimant sees "Needs approval" and asks for it', askedLate.before === 'unasked' && askedLate.after === 'waiting', askedLate);
    const oldRule = await a.page.evaluate(() => { const T = O.team, at = (T._.local.get('team:main') || {}).body || T._.rows.get(T._.ridKey.get('team:main')).body; return at.approve.moreAt && at.approve.moreAt.claim > 0; });
    ok('…a claim made before claims needed approval stays owed back (the rule keeps when claims began to need it)', oldRule === true, oldRule);
    await pull(c); await pull(m); await pull(a);
    const mayC = await c.page.evaluate(id => { const ap = O.store.db.approvals.find(x => x.ref === id); return O.P.mayDecide(O.team, ap, O.team.me.mid, O.team.me.role).ok; }, A2);
    const mayM = await m.page.evaluate(id => { const ap = O.store.db.approvals.find(x => x.ref === id); return O.P.mayDecide(O.team, ap, O.team.me.mid, O.team.me.role).ok; }, A2);
    ok('a claim is decided only by one who holds Money (not a member without it; an admin or a member with Money when admins approve)', mayC === false && mayM === false, { mayC, mayM });
    await c.page.evaluate(async id => { const ap = O.store.db.approvals.find(x => x.ref === id); await O.P.decide(O.team, ap, 'yes'); await O.settle(); }, A2);
    const before = await a.page.evaluate(async id => { await O.sync.pull(O.team); await O.settle(); const rows = await O.C.readable(O.team); return rows.find(r => r.rec.id === id).state; }, A2);
    ok('…a "yes" from a member without Money approves nothing', before === 'waiting', before);
    const words = await a.page.evaluate(async id => { const ap = O.store.db.approvals.find(x => x.ref === id); return O.P.aboutWords(O.team, ap); }, A2);
    ok('…the admin\'s Approvals card says what and how much (they hold Money)', /gaffer tape/.test(words) && /18\.00/.test(words), words);
    await a.page.evaluate(async id => { const ap = O.store.db.approvals.find(x => x.ref === id); await O.P.decide(O.team, ap, 'yes'); await O.settle(); }, A2);
    const owed = await a.page.evaluate(async () => { const rows = await O.C.readable(O.team); return O.C.owed(rows).map(g => g.mid + ':' + g.cur + g.total + ':' + g.items.length); });
    ok('approved: owed back to the claimant with the first claim (which needed none), by currency', owed.length === 1 && owed[0] === bm + ':£60.5:2', owed);
    // An older build refuses an approval of a claim as `shape` (a `what` it does not know), marking no level; once that
    // device updates, it opens the approval at its next pull, and a shape refusal is marked with what this build reads.
    await pull(b);
    const reshape = await b.page.evaluate(async id => {
      const x = O.team._, ap = O.store.db.approvals.find(v => v.ref === id), rid = 'appr:' + ap.id, k = x.ridKey.get(rid), r = x.rows.get(k);
      x.rows.set(k, { s: r.s, k, rid: '', ver: 0, ct: '', ok: false, bad: { ver: r.ver, e: r.e, f: r.f, ct: r.ct, why: 'shape', at: Date.now() } }); x.ridKey.delete(rid);
      await O.sync.pull(O.team); await O.settle();
      const n = x.rows.get(k), shown = O.store.db.approvals.some(v => v.id === ap.id);
      return { ok: !!(n && n.ok && n.rid === rid && !n.bad), shown };
    }, A2);
    ok('…an approval of a claim an older build refused (a `what` it did not know, refused as its shape) is opened by the updated Vdex at its next pull', reshape.ok && reshape.shown, reshape);
    const syncJs = require('fs').readFileSync(path.join(ROOT, 'js/org/sync.js'), 'utf8');
    ok('…a shape refusal is marked with the level this build reads, and one from a build that read less is tried once more', /why === 'kind' \|\| why === 'shape' \? \{ reads: BUDGET_READS \}/.test(syncJs) && /\(row\.bad\.why === 'kind' \|\| row\.bad\.why === 'shape'\) && !\(\(Number\(row\.bad\.reads\) \|\| 0\) >= BUDGET_READS\)/.test(syncJs));

    /* ---- a department's lead approves, only with Money ---- */
    await a.page.evaluate(async ([bm, cm]) => { await O.team.admin.depts([{ id: 'dsound', name: 'Sound', crew: [], lead: cm }]); await O.team.admin.inDepts(bm, ['dsound']); await O.team.admin.approve({ who: 'lead', what: [], more: ['claim'] }); await O.settle(); }, [bm, cm]);
    await pull(b);
    const led = await b.page.evaluate(async () => { const r = await O.C.make(O.team, { what: 'TEAM-SECRET batteries', cat: 'Gear', amount: 5, currency: '£' }); await O.settle(); return { id: r.id, dept: (O.store.db.approvals.find(x => x.ref === r.id) || {}).dept }; });
    await pull(c);
    const leadC = await c.page.evaluate(id => { const ap = O.store.db.approvals.find(x => x.ref === id); return ap ? O.P.mayDecide(O.team, ap, O.team.me.mid, O.team.me.role).ok : 'none'; }, led.id);
    ok('with leads approving: the claimant\'s department lead who holds no Money may not decide a claim', led.dept === 'dsound' && leadC === false, { led, leadC });
    await a.page.evaluate(async mm => { await O.team.admin.depts([{ id: 'dsound', name: 'Sound', crew: [], lead: mm }]); await O.settle(); }, mm);
    const leadM = await until(async () => { await pull(m); return m.page.evaluate(id => { const ap = O.store.db.approvals.find(x => x.ref === id); return ap && O.P.mayDecide(O.team, ap, O.team.me.mid, O.team.me.role).ok; }, led.id); });
    ok('…a lead who holds Money may', leadM === true, leadM);
    await m.page.evaluate(async id => { const ap = O.store.db.approvals.find(x => x.ref === id); await O.P.decide(O.team, ap, 'no'); await O.settle(); }, led.id);
    await pull(b);

    /* ---- the admin marks it paid; the claimant's signature guards the amount ---- */
    await a.page.evaluate(async () => { const rows = await O.C.readable(O.team); for (const r of rows.filter(r => r.state === 'owed')) await O.C.markPaid(O.team, r.rec, { how: 'Bank transfer', on: '2030-05-10' }); await O.settle(); });
    const paidB = await until(async () => { await pull(b); return b.page.evaluate(async () => { const rows = await O.C.readable(O.team); const p = rows.filter(r => r.state === 'paid' && r.ok); return p.length === 2 && rows.length === 3 && rows.some(r => r.state === 'declined') ? p.map(r => r.paid.how).join() : null; }); });
    ok('the admin marks both paid: the claimant sees them paid back, how, and still as they claimed them (the declined one stays declined)', paidB === 'Bank transfer,Bank transfer', paidB);
    const changed = await a.page.evaluate(async id => { const r = O.C.list().find(x => x.id === id), g = await O.C.openClaim(O.team, r); return { as: await O.C.signedOk(O.team, r, g), more: await O.C.signedOk(O.team, r, { ...g, c: { ...g.c, amount: 4250 } }), paidOther: await O.C.paidOf(O.team, r, { ...g, c: { ...g.c, amount: 4250 } }) }; }, CID);
    ok('a claim whose amount was changed after it was claimed no longer checks, nor does its payment', changed.as === true && changed.more === false && changed.paidOther === null, changed);
    const memberPaid = await m.page.evaluate(async id => { try { await O.C.markPaid(O.team, O.C.list().find(x => x.id === id)); return 'done'; } catch (e) { return e.message; } }, CID);
    ok('…a member with Money cannot mark one paid (an admin does)', /Only an admin/.test(memberPaid), memberPaid);

    /* ---- a freelancer in the team's chat ---- */
    await pull(f);
    const fr = await f.page.evaluate(async () => { try { const r = await O.C.make(O.team, { what: 'TEAM-SECRET parking', amount: 9, currency: '£' }); await O.settle(); return { id: r.id, left: O.team.pending().n }; } catch (e) { return { err: e.message }; } });
    ok('a freelancer in the team\'s chat claims their own: sent', !!fr.id && fr.id.startsWith(fm + '.') && fr.left === 0, fr);
    const frA = await until(async () => { await pull(a); const r = await reads(a); return r[fr.id] || null; });
    const frB = await until(async () => { await pull(b); const r = await reads(b); return fr.id in r ? { v: r[fr.id] } : null; });
    ok('…the admin reads it; a member without Money does not', frA === 'TEAM-SECRET parking|9|0' && frB && frB.v === null, { frA, frB });

    /* ---- a Money holder loses Money: sealed out of the next version ---- */
    const mDid = await m.page.evaluate(() => O.team.me.did);
    await a.page.evaluate(async mid => { await O.team.admin.pages(mid, ['bookings']); await O.settle(); }, mm);
    const resealed = await until(async () => { await pull(b); return b.page.evaluate(async did => { await O.C.reseal(O.team); await O.settle(); const r = O.C.list().filter(x => x.mid === O.team.me.mid); return r.length && r.every(x => !(did in x.box)) ? r.length : 0; }, mDid); });
    ok('a member who no longer holds Money: the claimant\'s device seals its claims again without their device', resealed === 3, resealed);
    const rM2 = await until(async () => { await pull(m); const r = await reads(m); return r[CID] === null ? r : null; });
    ok('…and that member\'s device cannot open the new version', !!rM2, rM2);

    /* ---- more readers than boxes ---- */
    const cut = await b.page.evaluate(() => { const members = {}, dh = 'x'; for (let i = 0; i < 13; i++) members['m' + i] = { role: 'admin', devices: Object.fromEntries([0, 1, 2, 3, 4].map(k => ['d' + i + '.' + k, { dh }])) }; members.late = { role: 'member', pages: [], devices: { 'late.0': { dh }, 'late.1': { dh } } }; const T = { _: { state: { members } } }, got = [...O.C.readers(T, 'late').keys()].slice(0, O.proto.TB.boxes); return { n: got.length, mine: got.filter(d => d.startsWith('late.')).length }; });
    ok('with more Money holders\' devices than a claim has boxes, the claimant\'s own devices are always among its readers', cut.n === 60 && cut.mine === 2, cut);

    /* ---- an older Vdex in the team ---- */
    const older = await b.page.evaluate(async cDid => { const x = O.team._, d = x.devs.get(cDid); x.devs.set(cDid, { ...d, reads: 6 }); const r = { ready: O.team.budgetReady }; try { await O.C.make(O.team, { what: 'x', amount: 1 }); r.made = true; } catch (e) { r.err = e.message; } x.devs.set(cDid, d); return r; }, await c.page.evaluate(() => O.team.me.did));
    ok('with a device on an older Vdex in the team, no claim is written, and it says why', older.ready === false && !older.made && /newest Vdex/.test(older.err), older);

    /* ---- the card ---- */
    const card = await b.page.evaluate(async () => { const el = document.createElement('div'); document.body.append(el); O.C.card(el, O.team); await O.wait(() => el.querySelector('[data-claim]')); await new Promise(r => setTimeout(r, 300)); return { text: el.textContent, owed: !!el.querySelector('.org-tb-owed'), btn: !!el.querySelector('[data-claim-new]') }; });
    ok('the claimant\'s card lists their claims and their state, with Claim an expense, and no list of what is owed to others', /Your claims/.test(card.text) && /Paid back/.test(card.text) && card.btn && !card.owed, card.text.slice(0, 300));
    for (const d of [a, b, c, m, f]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { ok('ran without throwing', false, e.stack || String(e)); }
  finally { await browser.close(); if (org) await org.stop(); }
})();
