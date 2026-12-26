// 启动预览 · The Journal's launch preview from this device, in a REAL browser (ADR 0060 P4, web/note-launch.inline.html).
// Throwaway nodes with generated notes only, behind the shaping proxy (test/helpers-shape-proxy.mjs). Each case warms the
// device first (one open on a fast link: the list and the note are on this device), then relaunches the shell.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS (switch on):
//  1. The note API +1.5 s: the note's text is on screen long before the node answers, read-only ("Updating…"); no ink is
//     taken on the copy; after the answer writing unlocks on the node's copy and a stroke saves.
//  2. The note API hangs: the copy stays after the read limit, read-only, and the page says why; nothing is written.
//  3. Two devices: A edits page 3; B opens its old copy, cannot write on it, shows A's text after the check; nothing lost.
//     Touched, and A changed the page B is on: the page stays, one line offers the new copy, the curtain says the pen waits
//     for the tap; a tap shows it. (Touched with the page on screen unchanged: test/note-launch-review-e2e.test.mjs.)
//  4. A writing replay from launch on loses 0 strokes: none is drawn on the copy, every one drawn after is saved, and the
//     pen waits no longer than the node's answer.
//  5. The copy asks the node for no photo while the note is read (the photo's bytes would share a slow link with the
//     note's read); the photo is asked for, and drawn, once the node answered.
// CONTROLS on a node with the switch off (offline.journal_preview = false): the text waits for the node (1, 2), and the
// reads are today's: the list first, the note only after the list answered (same requests, same order).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { MARK, A_TXT, SLOW_MS, READ_MS, isData, TXT, NOTE, launchNode, frameOf, state, until, ctxOf as ctxFor, warm, launch, penStroke, fingerPress,
  deviceAEdits as aEdits, page3 } from './helpers-note-launch.mjs';

let browser; const N = {};
before(async () => { if (skip) return; N.on = await launchNode({}); N.off = await launchNode({ journal_preview: false }); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); for (const n of Object.values(N)) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

const ctxOf = () => ctxFor(browser);
const deviceAEdits = (n) => aEdits(n, browser);

test('API +1.5 s: the copy is on screen at once, read-only ("Updating…"), takes no ink; then writing unlocks and saves', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const { p } = await launch(N.on, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  assert.equal(shown.s.lock, true, 'read-only: the curtain is up'); assert.equal(shown.s.locked, true);
  assert.ok(shown.s.lockText.includes(TXT.updating), `the small "updating" state (${shown.s.lockText})`);
  assert.equal(await penStroke(shown.f), false, 'no ink on the copy');
  const open = await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'unlocked');
  assert.ok(open.ms > 0);
  assert.equal(await penStroke(open.f), true, 'the pen writes on the node\'s copy');
  for (let i = 0; i < 100 && !(N.on.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  assert.equal(N.on.disk().pages[0].strokes.length, 1, 'and the stroke reached the node');
  await ctx.close();
});

test('CONTROL, switch off: with the API +1.5 s the text waits for the node', { skip, timeout: 120000 }, async () => {
  N.off.reset(); const ctx = await ctxOf(); await warm(N.off, ctx);
  const { p, t0 } = await launch(N.off, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  await until(p, (s) => s.text.includes(MARK), 20000, 'the note');
  assert.ok(Date.now() - t0 >= SLOW_MS, 'not before the node answered: no copy is shown');
  await ctx.close();
});

test('API hangs: after the read limit the copy stays, read-only, the page says why, and nothing is written', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const before = fs.statSync(path.join(N.on.root, 'workspace', 'data', 'notes', 'entry-n0.json')).mtimeMs;
  const { p, t0 } = await launch(N.on, ctx, (u) => (isData(u) ? 'hang' : 0));
  await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const kept = await until(p, (s) => s.kept, READ_MS + 15000, 'the kept copy');
  assert.ok(Date.now() - t0 >= READ_MS, 'only after the read limit');
  assert.ok(kept.s.text.includes(MARK), 'the copy is still on screen'); assert.ok(kept.s.lockText.includes(TXT.readOnly), `it says why (${kept.s.lockText})`);
  assert.equal(await penStroke(kept.f), false, 'and takes no ink');
  await p.waitForTimeout(1000);
  assert.equal(fs.statSync(path.join(N.on.root, 'workspace', 'data', 'notes', 'entry-n0.json')).mtimeMs, before, 'nothing was written');
  await ctx.close();
});

test('CONTROL, switch off: with the API hung no note text shows at all', { skip, timeout: 120000 }, async () => {
  N.off.reset(); const ctx = await ctxOf(); await warm(N.off, ctx);
  const { p } = await launch(N.off, ctx, (u) => (isData(u) ? 'hang' : 0));
  // The Journal itself must be up (its page is no data read, so it loads): with no frame there is no note text to
  // look for, and "nothing on screen" would pass without a Journal (R14).
  await until(p, (s) => s.strokes >= 0, 30000, 'CONTROL: the Journal frame loaded, its pad is up');
  await p.waitForTimeout(READ_MS + 3000);
  const f = frameOf(p), s = f && await state(f);
  assert.ok(s && s.strokes >= 0, `CONTROL: the Journal frame is still up to be read (${JSON.stringify(s)})`);
  assert.ok(!s.text.includes(MARK), 'nothing of the note on screen');
  await ctx.close();
});

test('two devices, untouched: B opens its old copy read-only, shows A\'s page 3 after the check, nothing lost', { skip, timeout: 180000 }, async () => {
  N.on.reset(); const b = await ctxOf(); await warm(N.on, b);
  await deviceAEdits(N.on);
  const { p } = await launch(N.on, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(shown.s.locked, true, 'B\'s old copy is read-only (the pen is tried in the touched case: a try is a touch)');
  const open = await until(p, (s) => !s.lock && s.locked === false, 20000, 'B after the check');
  assert.equal(open.s.line, '', 'untouched: swapped quietly, no line');
  assert.ok((await page3(open.f)).includes(A_TXT), 'B shows A\'s text');
  assert.equal(await penStroke(open.f), true, 'B writes on the node\'s copy now');
  for (let i = 0; i < 100 && !(N.on.disk().pages[2].strokes || []).length; i++) await p.waitForTimeout(100);
  const d = N.on.disk();
  assert.ok(String(d.pages[2].pageHtml).includes(A_TXT), 'A\'s edit is still on the node'); assert.equal(d.pages[2].strokes.length, 1, 'and B\'s stroke joined it');
  await b.close();
});

const A1 = 'DEVICE-A-PAGE1-4471';   // A's edit of the page B reads on (page 1): the case where B's page itself changed
test('two devices, touched, the page on screen changed: it stays; one line offers A\'s copy and the curtain says the pen waits for it; a tap shows it', { skip, timeout: 180000 }, async () => {
  N.on.reset(); const b = await ctxOf(); await warm(N.on, b);
  await aEdits(N.on, browser, 0, `${MARK} ${A1}`);
  const { p } = await launch(N.on, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(await penStroke(shown.f), false, 'B could not write on its old copy');
  await fingerPress(shown.f);   // a finger press on the page
  const held = await until(p, (s) => !!s.line, 20000, 'the line');
  assert.equal(held.s.line, TXT.newer); assert.equal(held.s.locked, true, 'the copy stays read-only meanwhile');
  assert.ok(held.s.text.includes(MARK) && !held.s.text.includes(A1), 'the page the reader is on stays');
  assert.ok(held.s.lock && held.s.lockText.includes(TXT.tapToWrite), `the page says why the pen waits (${held.s.lockText})`);
  await held.f.click('.pnl-line.on');
  const open = await until(p, (s) => !s.line && s.locked === false && !s.lock, 5000, 'after the tap');
  assert.ok(open.s.text.includes(A1), 'the tap showed A\'s copy');
  assert.equal(await penStroke(open.f), true, 'and the pen writes on it');
  await b.close();
});

test('a writing replay from launch loses 0 strokes: none lands on the copy, all after the answer are saved', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const { p } = await launch(N.on, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const t1 = Date.now(); let refused = 0, took = 0, firstOk = null;
  while (took < 10) {   // a stroke every ~100 ms from the copy on, until ten strokes were taken
    const f = frameOf(p); const ok = f && await penStroke(f).catch(() => false);
    if (ok) { took++; if (firstOk == null) firstOk = Date.now() - t1; } else refused++;
    if (Date.now() - t1 > SLOW_MS + READ_MS + 5000) assert.fail(`the pen is blocked past the node answer and the read limit: ${JSON.stringify(await state(frameOf(p)))}`);
    await p.waitForTimeout(60);
  }
  assert.ok(refused > 0, `CONTROL (R14): strokes were tried on the copy (${refused})`);
  const s = await state(frameOf(p)); assert.equal(s.strokes, took, 'every stroke the pad took is on the page; none from the copy');
  for (let i = 0; i < 100 && (N.on.disk().pages[0].strokes || []).length < took; i++) await p.waitForTimeout(100);
  assert.equal(N.on.disk().pages[0].strokes.length, took, `all ${took} reached the node: 0 lost (first taken ${firstOk} ms after the copy showed)`);
  assert.ok(shown.ms >= 0);
  await ctx.close();
});

test('switch off = today\'s reads: the note is asked only after the list answered; switch on: beside it', { skip, timeout: 120000 }, async () => {
  const order = async (n) => {
    n.reset(); const ctx = await ctxOf(); await warm(n, ctx);
    const at = {}; const { p } = await launch(n, ctx, (u) => { if (isData(u)) { const k = /journal\.json/.test(u) ? 'idx' : /entry-n0/.test(u) ? 'note' : null; if (k && at[k] == null) at[k] = Date.now(); } return isData(u) ? SLOW_MS : 0; });
    await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'opened');
    const seen = n.proxy.log.seen.filter((k) => k.includes('/api/data/')).map((k) => k.replace(/\?.*$/, '').replace(/^GET /, ''));
    await ctx.close(); return { at, seen };
  };
  const off = await order(N.off), on = await order(N.on);
  assert.ok(off.at.note - off.at.idx >= SLOW_MS - 50, `off: the note read waits for the list (${off.at.note - off.at.idx} ms)`);
  assert.ok(off.seen.indexOf(off.seen.find((k) => k.includes('journal.json'))) < off.seen.indexOf(off.seen.find((k) => k.includes('entry-n0'))), 'off: list first');
  // Each read is held SLOW_MS at the proxy, so two starts less than SLOW_MS apart overlap, whichever came first.
  // (A signed difference would also pass a note read that ended before the list read began: one after the other.)
  assert.ok(Math.abs(on.at.note - on.at.idx) < SLOW_MS - 200, `on: the note read and the list read overlap (starts ${on.at.note - on.at.idx} ms apart)`);
});

// A 1x1 PNG, uploaded through the node's own route so the note holds a real uploads/ path.
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('photos: the copy asks the node for none while the note is read; after the answer the photo is asked for and drawn', { skip, timeout: 120000 }, async () => {
  const port = Number(new URL(N.on.url).port);
  const up = await (await fetch(`http://127.0.0.1:${port}/api/upload`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + OWNER_TOKEN },
    body: JSON.stringify({ name: 'launch-photo.png', data: PNG1 }) })).json();
  assert.ok(up.ok && up.path, `CONTROL: the photo is on the node (${JSON.stringify(up)})`);
  const nb = JSON.parse(JSON.stringify(NOTE)); nb.pages[0].images = [{ id: 'im1', path: up.path, x: 0.6, y: 0.05, w: 0.3, h: 0.2 }];
  N.on.reset(nb); const ctx = await ctxOf();
  // Warm the note but leave this photo uncached. A cached upload no longer needs a network request.
  const photoRoute='**/api/data/'+up.path;
  await ctx.route(photoRoute,r=>r.fulfill({status:404,body:''}));
  await warm(N.on, ctx);
  await ctx.unroute(photoRoute);
  const at = {}; const name = up.path.split('/').pop();
  const { p } = await launch(N.on, ctx, (u) => { if (isData(u)) { const k = u.includes(name) ? 'photo' : /entry-n0/.test(u) ? 'note' : null; if (k && at[k] == null) at[k] = Date.now(); } return isData(u) ? SLOW_MS : 0; });
  await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const open = await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'unlocked');
  assert.ok(at.note != null, 'CONTROL: the note was read from the node');
  for (let i = 0; i < 100 && at.photo == null; i++) await p.waitForTimeout(50);
  assert.ok(at.photo != null, 'the photo is asked for once the note is open');
  assert.ok(at.photo - at.note >= SLOW_MS - 50, `not before the node answered the note (${at.photo - at.note} ms after the note read began)`);
  let unresolved = 1; for (let i = 0; i < 100 && unresolved; i++) { unresolved = await open.f.evaluate(() => pad.printInfo().pages[0].unresolved); if (unresolved) await p.waitForTimeout(100); }   // eslint-disable-line no-undef
  assert.equal(unresolved, 0, 'and it is drawn');
  N.on.reset(); await ctx.close();
});
