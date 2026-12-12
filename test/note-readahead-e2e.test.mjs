// 预读 · Read-ahead in the Continuous book, in a REAL browser (owner iPad 2026-12-07, v5.48.7: every cross-date
// swipe on a 2.8 MB note flashed "尚未载入 · Not loaded yet … Retry" while the load was simply in flight).
// Pins: (1) an in-flight load never shows the not-loaded alarm, only "Opening…"; (2) a neighbour read ahead
// shows at once; (3) a read-ahead copy made stale by another device is replaced by the server's copy and is
// NEVER written back, and a stroke on it is not taken. Throwaway root (helpers-note-link), never the live node.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, pageCmd } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
// ~3 MB of ink spread over many pages: the owner's note size, so the read takes real time in both engines.
const BIG_PAGES = 24, PTS = 5000;
const stroke = (k) => ({ color: '#222', size: 2, tool: 'pen', points: Array.from({ length: PTS }, (_, i) => [100 + (i % 500), 100 + k * 3 + (i % 7), 0.5]) });
const page = (id, txt, ink) => ({ id, strokes: ink ? [stroke(1), stroke(2)] : [], images: [], pageHtml: `<div>${txt}</div>` });
const bigPages = (last) => [page('p1', 'JAN-ONE-A', true), ...Array.from({ length: BIG_PAGES - 2 }, (_, i) => page(`m${i}`, `MID-${i}`, true)), page('p2', last, true)];
const NOTES = [
  { id: 'jan1note', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: bigPages('JAN-ONE-B') },
  { id: 'jan2note', created: at(Y, 1, 2, 8), updated: Date.now() - 60000, pages: [page('p3', 'JAN-TWO')] },
];
const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(entryFile(n.id), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const SLOW_MS = 2500;   // the delayed read: long past PENDING_SHOW_MS (600), short of PENDING_STALL_MS (8000)
const pageText = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
// Every message the curtain ever shows, from now on.
const watchCurtain = (f) => f.evaluate(() => { window.__lock = []; const el = document.querySelector('.pan-lock');
  new MutationObserver(() => { if (el.classList.contains('on')) window.__lock.push(el.querySelector('.pan-lockmsg').textContent); }).observe(el, { attributes: true, childList: true, subtree: true }); });

test('a slow cross-date load says Opening…, never Not loaded; a read-ahead shows at once and its stale copy is replaced, never saved', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  assert.ok(fs.statSync(entryFile('jan1note')).size > 2.5e6, 'precondition: the big note is ~3 MB');
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  // The slow network, in the page: Playwright's route() does not see the shell's data reads in WebKit, so the shell's
  // own fetch is delayed for Jan 1 while window.__slow is set (both engines take the same path).
  await p.addInitScript((ms) => { const f = window.fetch; window.fetch = async (u, o) => {
    if (window.__slow && String(u).includes('entry-jan1note.json')) await new Promise((x) => setTimeout(x, ms)); return f(u, o); }; }, SLOW_MS);
  let reads = 0; p.on('request', (q) => { if (q.url().includes('entry-jan1note.json')) reads++; });
  const setSlow = (v) => p.evaluate((x) => { window.__slow = x; }, v);
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('JAN-TWO'), null, { timeout: 15000 });   // opens at the end of the book
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'));
  for (let i = 0; i < 100 && reads < 1; i++) await new Promise((x) => setTimeout(x, 100));
  assert.ok(reads >= 1, 'the previous day was read ahead');
  await new Promise((x) => setTimeout(x, 1500));   // its reply parsed

  // Another device saves Jan 1 meanwhile: the read-ahead copy is now STALE.
  const fresh = { pages: bigPages('JAN-ONE-NEWER') };
  fs.writeFileSync(entryFile('jan1note'), JSON.stringify(fresh));
  await setSlow(true); await watchCurtain(frame);
  const t0 = Date.now(); await pageCmd(frame, 'prev');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('JAN-ONE-B'), null, { timeout: 1500 });
  assert.ok(Date.now() - t0 < 1500, 'the read-ahead copy shows at once, not after the slow read');
  assert.ok(await frame.evaluate(() => document.querySelector('.pan-lock').classList.contains('opening')), 'while the real read runs: the see-through Opening… curtain');
  // A pen on the shown copy: since 2026-12-12 the curtain lets it through (a seen page never waits); PANote holds the
  // stroke and adds it to the fresh copy (note-open-local-e2e proves the ink is kept). The stale PAGES are never written.
  const hit = await frame.evaluate(() => { const r = document.querySelector('.pan-lock').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const el = document.elementFromPoint(x, y);
    const ev = (t, dx) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 7, isPrimary: true, clientX: x + dx, clientY: y, pressure: 0.6 });
    el.dispatchEvent(ev('pointerdown', 0)); for (const dx of [30, 70]) el.dispatchEvent(ev('pointermove', dx)); el.dispatchEvent(ev('pointerup', 70));
    return !!el.closest('.pan-lock'); });
  assert.ok(!hit, 'the pen reaches the shown page: the Opening… curtain is see-through to it');
  // The floating toolbar's mode button sits above the curtain: Text mode must be refused on the stale copy
  // (typing there would be dropped without a word when the server copy arrives; GPT r1 P1 #2).
  await frame.evaluate(() => { const b = document.querySelector('.pan-mtext'); if (b) b.click(); });
  await new Promise((x) => setTimeout(x, 300));
  assert.notEqual(await frame.evaluate(() => document.querySelector('.pan-textlayer').contentEditable), 'true', 'no Text mode on a read-only copy');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('JAN-ONE-NEWER'), null, { timeout: 15000 });
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 5000 });
  await new Promise((x) => setTimeout(x, 2000));   // past the autosave debounce
  assert.doesNotMatch(fs.readFileSync(entryFile('jan1note'), 'utf8'), /JAN-ONE-B/, 'the stale read-ahead copy was never written');   // mtime: a held stroke may save, onto the fresh copy
  assert.match(fs.readFileSync(entryFile('jan1note'), 'utf8'), /JAN-ONE-NEWER/, 'the other device\'s save is intact');

  // Rapid swipes back and forth across the boundary on the slow network: never the not-loaded alarm.
  for (let i = 0; i < 3; i++) {
    // As fast as the pad accepts: a press mid-slide is ignored (FLIP_MS 280 + 40), so each one lands while the slow read runs.
    await pageCmd(frame, 'next'); await new Promise((x) => setTimeout(x, 400));
    await pageCmd(frame, 'prev'); await new Promise((x) => setTimeout(x, 400));
    await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 20000 });
  }
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 20000 });
  const seen = await frame.evaluate(() => window.__lock);
  assert.ok(!seen.some((t) => /Not loaded|尚未载入/.test(t)), `an in-flight load never shows the not-loaded alarm (${JSON.stringify([...new Set(seen)])})`);
  await ctx.close();
});
