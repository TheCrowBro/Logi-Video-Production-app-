// Vdex for Organisations, a client share link's sealing and snapshot (B5a, idea 18; docs/organisations-design.md §15.18):
// the key lives only in the fragment; the passcode is part of the key; the proof the server checks says nothing of the
// key; the snapshot opens only with the link's own key (and passcode) and for the link it was made for; each file opens
// only in its place; and the snapshot carries only what was ticked: never a pay rate, a budget, a gear value, an
// emergency contact, and Money's documents only when ticked by someone who holds Money. In the browser.
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(URL0 + 'crew.html');
    const r = await page.evaluate(async () => {
      const C = await import('./js/org/clink-crypto.js'), M = await import('./js/org/clinks.js'), { CLINK } = await import('./js/org/proto.js');
      const tid = 't_' + 'A'.repeat(22), cid = C.b64u.enc(C.random(16)), key = C.b64u.enc(C.random(32));
      const frag = C.fragmentOf({ tid, cid, key, pass: true }), back = C.readFragment(frag);
      const badFrags = ['#', '#' + tid + '.' + cid, '#' + tid + '.' + cid + '.short', '#' + tid + '.' + cid + '.' + key + '.x', '#t_x.' + cid + '.' + key, '#' + tid + '.' + cid + '.' + key + '.p.p'].map(C.readFragment);
      const rounds = 1000;
      const a = await C.derive({ tid, cid, key, rounds }), a2 = await C.derive({ tid, cid, key, rounds });
      const p = await C.derive({ tid, cid, key, passcode: 'garden-42', rounds }), p2 = await C.derive({ tid, cid, key, passcode: 'garden-43', rounds });
      const other = await C.derive({ tid, cid: C.b64u.enc(C.random(16)), key, rounds });
      const content = { v: 1, kind: 'client', title: 'Launch <script>alert(1)</script>', made: 1 };
      const ct = await C.sealSnapshot({ enc: p.enc, tid, cid, content });
      const opened = await C.openSnapshot({ enc: p.enc, tid, cid, ct }), wrongPass = await C.openSnapshot({ enc: p2.enc, tid, cid, ct }), noPass = await C.openSnapshot({ enc: a.enc, tid, cid, ct });
      const moved = await C.openSnapshot({ enc: p.enc, tid, cid: C.b64u.enc(C.random(16)), ct });
      const tampered = JSON.parse(ct); const bx = C.b64u.dec(tampered.box); bx[3] ^= 1; tampered.box = C.b64u.enc(bx);
      const bent = await C.openSnapshot({ enc: p.enc, tid, cid, ct: JSON.stringify(tampered) });
      const bytes = new TextEncoder().encode('a photo'), f = await C.sealFile({ tid, cid, i: 0, bytes });
      const fOk = new TextDecoder().decode(await C.openFile({ tid, cid, i: 0, key: f.key, n: f.n, box: f.box }));
      let fMoved = 'opened'; try { await C.openFile({ tid, cid, i: 1, key: f.key, n: f.n, box: f.box }); } catch { fMoved = 'refused'; }
      const ph = await C.proofHash(a.proof);
      /* ---- the snapshot ---- */
      const db = { crew: [{ id: 'c1', name: 'Bea', role: 'Gaffer', phone: '+44 7000 000001', email: 'bea@x.test', rate: 450, dayRate: 450, emergencyName: 'Mum', emergencyPhone: '999' }], venues: [{ id: 'v1', name: 'Hall', address: '1 Long Road', notes: 'Venue secret note', hire: 300 }] };
      const b = { id: 'b1', title: 'Launch', client: 'Acme', type: 'Commercial', status: 'Confirmed', date: '2031-05-02', start: '09:00', end: '17:00', crew: ['c1'], crewCall: { c1: '07:30' }, venueId: 'v1', notes: 'Internal note', budget: { lines: [{ desc: 'Pay', amount: 999 }] }, hires: [{ id: 'h1', name: 'Hired Hank', rate: 777, phone: '123' }],
        callSheet: { generalCall: '08:00', lunch: '13:00', schedule: [{ date: '2031-05-02', time: '08:00', item: 'Setup' }], weather: 'Sun', dress: 'Black', notes: 'Bring ID', emergency: 'Hospital: 2 Road' },
        deliverables: [{ name: 'Cutdown', due: '2031-06-01', status: 'In edit', fee: 123 }], quote: { number: 'Q-001', lines: [{ desc: 'Shoot day', qty: 2, price: 1000 }], taxRate: 20 }, invoice: { number: 'INV-9', lines: [{ desc: 'Shoot day', qty: 2, price: 1000 }], taxRate: 20, payments: [{ amount: 600 }] } };
      const R = { crew: id => db.crew.find(c => c.id === id), venue: id => db.venues.find(v => v.id === id) };
      const def = M.snapshotOf(b, { parts: M.defaultParts(), ...R, team: 'Team X' });
      const all = M.snapshotOf(b, { parts: [...CLINK.parts], money: true, ...R, currency: '£' });
      const noMoneyKey = M.snapshotOf(b, { parts: [...CLINK.parts], money: false, ...R });
      const contactsAlone = M.snapshotOf(b, { parts: ['contacts'], ...R }), crewAlone = M.snapshotOf(b, { parts: ['crew'], ...R });
      const holder = { len: a.holder.length, sameWithPass: a.holder === p.holder && p.holder === p2.holder, notProof: a.holder !== a.proof && p.holder !== p.proof, otherLink: other.holder !== a.holder, notKey: !a.holder.includes(key) };
      return { holder, frag, back, badFrags, same: a.proof === a2.proof && C.b64u.enc(a.enc) === C.b64u.enc(a2.enc), passDiffers: p.proof !== a.proof && p.proof !== p2.proof && C.b64u.enc(p.enc) !== C.b64u.enc(a.enc), otherDiffers: other.proof !== a.proof, proofLen: a.proof.length, proofNotKey: !a.proof.includes(key) && !C.b64u.enc(a.enc).includes(key),
        opened, wrongPass, noPass, moved, bent, fOk, fMoved, ph, proof: a.proof, def, all, noMoneyKey, contactsAlone, crewAlone, parts: CLINK.parts, words: Object.keys(M.PART_WORDS) };
    });
    ok('the link\'s fragment reads back: team, link, key and whether it has a passcode; anything else is no link', r.back && r.back.pass === true && r.frag.endsWith('.p') && r.badFrags.every(x => x === null), r.badFrags);
    ok('the same key gives the same proof and key; a passcode changes both, and another passcode again; another link another proof', r.same && r.passDiffers && r.otherDiffers && r.proofLen === 43);
    ok('the proof carries nothing of the key', r.proofNotKey);
    ok('the holder\'s proof comes from the key alone (the same whatever passcode is typed), is not the proof, is the link\'s own, carries nothing of the key', r.holder.len === 43 && r.holder.sameWithPass && r.holder.notProof && r.holder.otherLink && r.holder.notKey, r.holder);
    const nodeHash = crypto.createHash('sha256').update('vdex-org client proof v1\n' + r.proof).digest('base64url');
    ok('the device hashes the proof as the server does (cloudflare/org/clinks.mjs proofHash)', r.ph === nodeHash, [r.ph, nodeHash]);
    ok('the snapshot opens with the link\'s key and passcode, its text as it was', r.opened && r.opened.title === 'Launch <script>alert(1)</script>');
    ok('…and not with another passcode, without the passcode, under another link, or changed by a byte', r.wrongPass === null && r.noPass === null && r.moved === null && r.bent === null);
    ok('a file opens in its own place only', r.fOk === 'a photo' && r.fMoved === 'refused');
    const text = JSON.stringify(r.def), all = JSON.stringify({ ...r.all, made: 0 }), nm = JSON.stringify(r.noMoneyKey);
    ok('by default: the dates, call times, schedule, location and deliverables; no crew, notes, call sheet details or money', r.def.title === 'Launch' && r.def.team === 'Team X' && r.def.schedule.rows.length === 1 && r.def.location.venue === 'Hall' && r.def.deliverables[0].name === 'Cutdown' && !r.def.crew && !r.def.notes && !r.def.money && !r.def.callsheet && !/Bea|Internal note|Bring ID|Q-001/.test(text), text);
    ok('never a pay rate, a hire, the budget, a venue\'s notes or price, a fee, or anyone\'s emergency contact, whatever is ticked', !/450|777|Hired Hank|999|Venue secret|300|"fee"|Mum|"rate"|budget|hires/.test(all), all);
    ok('crew contacts only when ticked with the crew', r.all.crew[0].phone === '+44 7000 000001' && r.all.crew[0].call === '07:30' && !r.contactsAlone.crew && !/7000/.test(JSON.stringify(r.contactsAlone)) && r.crewAlone.crew[0].name === 'Bea' && !/7000|bea@x/.test(JSON.stringify(r.crewAlone)));
    ok('Money ticked by someone who holds it: the quote and invoice with their totals (tax and what was paid)', r.all.money && r.all.money.currency === '£' && r.all.money.quote.total === 2400 && r.all.money.invoice.paid === 600 && r.all.money.invoice.number === 'INV-9', JSON.stringify(r.all.money));
    ok('…and never by a device that does not hold Money, even ticked', !r.noMoneyKey.money && !/Q-001|INV-9/.test(nm));
    ok('every part the server takes has words on the sheet', r.parts.every(p => r.words.includes(p)) && r.words.length === r.parts.length);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally { await browser.close(); }
})();
