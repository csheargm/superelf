// 启动预览 · review 2026-12-16 round 1 of the Journal's launch copy (ADR 0060 P4), in a REAL browser.
// Throwaway nodes with generated notes only (test/helpers-note-launch.mjs). PA_E2E_ENGINE=webkit runs it in Safari's engine.
//  1. Touched, the page on screen unchanged (A edited page 3, B reads page 1): no line, the pen writes once the node
//     answered (it stayed blocked behind the line before), and nothing is lost.
//  2. The node's list names another note and B touched the copy: the line offers it, and the title still names the note
//     on the pad (it named the other note before); B's stroke saves to the note shown.
//  3. The list read is slow: New, open and rename wait for it (a note made on the copy's list was dropped and its later
//     saves failed); the pen waits for the list too, not only for the note; afterwards a new note saves twice.
//  4. The list read hangs and fails while the note answered: no ink is ever taken and no save is sent (ink taken before
//     could never be saved); the copy stays and says why.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { stopWeb } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { MARK, A_TXT, SLOW_MS, READ_MS, isData, TXT, TITLE, page, launchNode, frameOf, state, until, ctxOf, warm, launch, penStroke, fingerPress,
  deviceAEdits, page3, writesOf } from './helpers-note-launch.mjs';

let browser, N;
before(async () => { if (skip) return; N = await launchNode({}); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); if (N) { await N.proxy.close(); await stopWeb(N.web); rmTemp(N.root); } });
const isIdx = (u) => /\/journal\.json/.test(u);
const writes = () => writesOf(N);

test('touched, the page on screen unchanged: no line, the pen writes once the node answered, nothing lost', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  await deviceAEdits(N, browser);   // page 3
  const { p } = await launch(N, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(await penStroke(shown.f), false, 'the try on the copy is refused (and is a touch)');
  const open = await until(p, (s) => !s.lock && s.locked === false, SLOW_MS + 4000, 'the pen back after the node answered');
  assert.equal(open.s.line, '', 'no line: the page B reads did not change');
  assert.ok(open.s.text.includes(MARK), 'B is still on page 1');
  assert.equal(await penStroke(open.f, 0.5), true, 'the pen writes');
  for (let i = 0; i < 100 && !(N.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  const d = N.disk();
  assert.equal(d.pages[0].strokes.length, 1, 'B\'s stroke reached the node'); assert.ok(String(d.pages[2].pageHtml).includes(A_TXT), 'and A\'s page 3 is kept');
  assert.ok(writes().length > 0, 'CONTROL: the write detector sees that save');
  assert.ok((await page3(open.f)).includes(A_TXT), 'B shows A\'s page 3');
  await b.close();
});

test('the node\'s list names another note and B touched the copy: the line offers it; the title still names the note shown', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  // Device A started a new note: the node's list now names it as the last one (written as A's save would leave it).
  const OTHER = 'Other note 另一篇';
  fs.writeFileSync(path.join(N.dir, 'entry-n1.json'), JSON.stringify({ v: 2, id: 'n1', created: Date.now(), updated: Date.now(), pages: [page('q0', '<div>other</div>')] }));
  N.list([{ id: 'n1', title: OTHER, created: Date.now(), updated: Date.now() + 1000, preview: '', pc: 1 }]);
  const { p } = await launch(N, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(shown.s.title, TITLE, 'CONTROL: the copy\'s title');
  await fingerPress(shown.f);
  const held = await until(p, (s) => !!s.line && !s.lock && s.locked === false, SLOW_MS + 5000, 'the line, and the pen back on the note shown');
  assert.equal(held.s.curId, 'n0'); assert.ok(held.s.text.includes(MARK), 'the page shown is n0\'s');
  assert.equal(held.s.title, TITLE, `the title names the note shown, not the one offered (${held.s.title})`);
  assert.equal(await penStroke(held.f, 0.5), true);
  for (let i = 0; i < 100 && !(N.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  assert.equal(N.disk().pages[0].strokes.length, 1, 'the stroke saved to the note shown');
  assert.equal((await state(held.f)).title, TITLE);
  await b.close();
});

test('the list read is slow: New waits for it with a notice, the pen waits for the list too; afterwards a new note saves twice', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  const { p } = await launch(N, b, (u) => (isData(u) ? (isIdx(u) ? SLOW_MS : 0) : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  await shown.f.evaluate(() => newEntry());   // eslint-disable-line no-undef
  await p.waitForTimeout(500);   // the note itself answered (0 ms) by now; the list has not (1.5 s)
  const s1 = await state(frameOf(p));
  assert.equal(s1.curId, 'n0', 'New waited: the copy\'s note is still the one open');
  assert.ok(s1.notice.includes(TXT.wait), `and says why (${s1.notice})`);
  assert.equal(await penStroke(frameOf(p)), false, 'the note answered, but the pen waits for the list');
  assert.ok(s1.lock && s1.lockText.includes(TXT.updating), `the curtain says "Updating" (${s1.lockText})`);
  const open = await until(p, (s) => !s.lock && s.locked === false, SLOW_MS + 4000, 'the list answered');
  assert.equal(open.s.notice.includes(TXT.wait), false, 'the waiting notice went with the copy\'s list');
  await open.f.evaluate(() => newEntry());   // eslint-disable-line no-undef
  await until(p, (s) => s.curId === null && !s.lock, 5000, 'a blank page');
  assert.equal(await penStroke(frameOf(p), 0.4), true);
  const id = (await until(p, (s) => typeof s.curId === 'string', 8000, 'the new note promoted')).s.curId;
  for (let i = 0; i < 100 && !N.index().some((e) => e.id === id); i++) await p.waitForTimeout(100);
  assert.ok(N.index().some((e) => e.id === id), 'the new note is on the node\'s list');
  assert.equal(await penStroke(frameOf(p), 0.6), true);
  for (let i = 0; i < 100 && (N.disk(id).pages[0].strokes || []).length < 2; i++) await p.waitForTimeout(100);
  assert.equal(N.disk(id).pages[0].strokes.length, 2, 'both strokes saved: the row stayed in the list');
  const s2 = await state(frameOf(p)); assert.ok(!/no entry|无条目/.test(s2.notice), s2.notice);
  await b.close();
});

test('the list read hangs and fails while the note answered: no ink taken, no save sent; the copy stays and says why', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  const mt = fs.statSync(path.join(N.dir, 'entry-n0.json')).mtimeMs;
  const { p } = await launch(N, b, (u) => (isData(u) ? (isIdx(u) ? 'hang' : 100) : 0));   // the note in 100 ms; the list never
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  const tries = [await penStroke(shown.f)];
  await p.waitForTimeout(600); tries.push(await penStroke(frameOf(p)));   // the note answered
  const kept = await until(p, (s) => s.lock && s.locked === true && s.lockText.includes(TXT.readOnly), READ_MS + 15000, 'the list failed');
  tries.push(await penStroke(kept.f), await penStroke(kept.f, 0.4));
  assert.deepEqual(tries, [false, false, false, false], 'no stroke was ever taken');
  assert.ok(kept.s.text.includes(MARK), 'the copy is on screen');
  await p.waitForTimeout(1500);
  assert.deepEqual(writes(), [], 'no save was sent');
  assert.equal(fs.statSync(path.join(N.dir, 'entry-n0.json')).mtimeMs, mt, 'the note file is untouched');
  await b.close();
});

// Review 2026-12-17: the kept copy's Retry read only the NOTE again. The list's failure had settled the copy's gate for
// good (PANoteLaunch failed → the pad's hold), so each Retry locked again and the Journal stayed read-only until it was
// reopened. Retry now reads the list again (the Journal's listAgain); once it reads, the Journal starts as on a launch.
// The button is disabled while a Retry's read is out (READ_MS at most here): wait for it, then press it.
const retry = async (p) => { let hit = false;
  for (const t0 = Date.now(); !hit && Date.now() - t0 < READ_MS + 15000; hit || await p.waitForTimeout(50)) hit = await frameOf(p).evaluate(() => { const b = document.querySelector('.pan-lock.on .pan-lockbtn'); if (!b || b.disabled || !b.offsetWidth) return false; b.click(); return true; });
  return hit; };

test('the list read failed and the copy is kept: Retry reads the list again; still failing it stays read-only, once it reads the pen writes and saves', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  const { p } = await launch(N, b, (u) => (isData(u) ? (isIdx(u) ? 'hang' : 100) : 0));   // the note in 100 ms; the list never
  await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  await until(p, (s) => s.lock && s.locked === true && s.lockText.includes(TXT.readOnly), READ_MS + 15000, 'the list failed: the copy is kept');
  const idxReads = () => N.proxy.log.seen.filter((k) => k.startsWith('GET ') && isIdx(k)).length;
  const r0 = idxReads();
  assert.equal(await retry(p), true, 'CONTROL: the curtain shows Retry');
  await until(p, () => idxReads() > r0, 5000, 'the list asked for again');
  await frameOf(p).waitForFunction(() => { const b = document.querySelector('.pan-lock.on .pan-lockbtn'); return b && !b.disabled; }, null, { timeout: READ_MS + 15000 });   // that read ended (it hung to the read limit)
  const still = await until(p, (s) => s.lock && s.locked === true && s.lockText.includes(TXT.readOnly), 5000, 'the list still fails: kept again');
  assert.ok(idxReads() > r0, `that Retry asked the node for the LIST again (${r0} to ${idxReads()} reads)`);
  assert.ok(still.s.text.includes(MARK), 'the copy is still on screen'); assert.equal(await penStroke(still.f), false, 'and still takes no ink');
  assert.deepEqual(writes(), [], 'no save was sent meanwhile');
  N.proxy.rule = () => 0;   // the node is in reach again
  assert.equal(await retry(p), true, 'CONTROL: Retry again');
  const open = await until(p, (s) => !s.lock && s.locked === false && s.text.includes(MARK), 20000, 'the list read: the Journal opened on the node\'s note');
  assert.equal(await open.f.evaluate(() => pad.scroll.info().readOnly), false, 'the copy is released');   // eslint-disable-line no-undef
  assert.equal(await penStroke(open.f, 0.5), true, 'the pen writes');
  for (let i = 0; i < 100 && !(N.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  assert.equal(N.disk().pages[0].strokes.length, 1, 'and the stroke is saved on the node');
  assert.ok(writes().length > 0, 'CONTROL: the write detector sees that save');
  assert.ok(!/无法读取笔记列表/.test((await state(frameOf(p))).notice), 'the "could not open your notes" line is gone');
  await b.close();
});
