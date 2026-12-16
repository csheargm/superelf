// 数据标签 · Data tags in a REAL browser (ADR 0060 P5, lib/data-etag.mjs, web/offline-client.js). Throwaway nodes with
// generated notes only, behind the shaping proxy (test/helpers-shape-proxy.mjs). Each case warms the device first (one
// open on a fast link: the list and the note are on this device, with the node's tag), then relaunches the shell into
// the Journal (open last app, P2). PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS (switch on):
//  1. Reopen with the note API +1.5 s: the note's read sends the copy's tag and the node answers a 304 with no body; the
//     text shows, writing unlocks, and a stroke drawn then reaches the node (the 304's text was the node's, no loss).
//  2. Two devices: A edits page 3; B reopens with its old copy and its old tag: the node answers 200 with A's text, B
//     shows it, B writes a stroke, and the node holds both (nothing lost, nothing overwritten).
// CONTROL on a node with the switch off (offline.data_etag = false): the same reopen sends the same requests (order of
// the reads sent at once aside); the note's read is a full 200 and the tag is never a reason for a 304.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, chromium } from './helpers-note-link.mjs';
import { stopWeb } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { MARK, A_TXT, SLOW_MS, isData, launchNode, until, ctxOf as ctxFor, warm, launch, penStroke, deviceAEdits as aEdits, page3 } from './helpers-note-launch.mjs';

let browser; const N = {};
before(async () => { if (skip) return; N.on = await launchNode({}); N.off = await launchNode({ data_etag: false }); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); for (const n of Object.values(N)) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

const ctxOf = () => ctxFor(browser);
const noteReads = (n) => n.proxy.log.answers.filter((a) => a.key.startsWith('GET /api/data/') && a.key.includes('entry-n0.json'));
const strokesOnNode = (n) => n.disk().pages.reduce((k, pg) => k + (pg.strokes || []).length, 0);
async function reopen(n, ctx) {
  n.proxy.log.answers.length = 0;
  const { p } = await launch(n, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  const open = await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 30000, 'unlocked');
  return { p, open };
}

test('reopen: the note\'s read sends the copy\'s tag and gets a 304 with no body; the text unlocks and a stroke reaches the node', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const { p, open } = await reopen(N.on, ctx);
  const reads = noteReads(N.on);
  assert.ok(reads.length >= 1, 'the note was read from the node');
  assert.ok(reads.every((a) => a.tag), `each read sent the copy's tag (${JSON.stringify(reads)})`);
  assert.ok(reads.some((a) => a.status === 304 && a.bytes === 0), `and one answer was a 304 with no body (${JSON.stringify(reads)})`);
  const before = strokesOnNode(N.on);
  assert.equal(await penStroke(open.f), true, 'the pen writes');
  for (let i = 0; i < 100 && strokesOnNode(N.on) === before; i++) await p.waitForTimeout(100);
  assert.equal(strokesOnNode(N.on), before + 1, 'and the stroke reached the node');
  assert.ok(String(N.on.disk().pages[0].pageHtml).includes(MARK), 'the note\'s text is whole');
  await ctx.close();
});

test('two devices: A edits page 3; B reopens with its old tag, gets A\'s text (a 200, never a 304), writes; nothing lost', { skip, timeout: 180000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  await aEdits(N.on, browser);
  const { p, open } = await reopen(N.on, ctx);
  const reads = noteReads(N.on);
  assert.ok(reads.some((a) => a.tag && a.status === 200 && a.bytes > 0), `B's old tag got the new text (${JSON.stringify(reads)})`);
  assert.ok(!reads.some((a) => a.status === 304), 'never a 304 on a stale tag');
  const shown = await until(p, () => true, 1000, 'frame');
  assert.ok((await page3(shown.f)).includes(A_TXT), 'B shows A\'s page 3');
  const before = strokesOnNode(N.on);
  assert.equal(await penStroke(open.f), true);
  for (let i = 0; i < 100 && strokesOnNode(N.on) === before; i++) await p.waitForTimeout(100);
  assert.equal(strokesOnNode(N.on), before + 1, 'B\'s stroke reached the node');
  assert.ok(String(N.on.disk().pages[2].pageHtml).includes(A_TXT), 'and A\'s page 3 is still there');
  await ctx.close();
});

test('CONTROL, switch off: the same reopen sends the same requests, and the note\'s read is a full 200', { skip, timeout: 180000 }, async () => {
  const seq = async (n) => { n.reset(); const ctx = await ctxOf(); await warm(n, ctx); const { p } = await reopen(n, ctx);
    // The reads behind the open settle: no new data read for 2 s (at most 15 s). GUESSED: the app's lazy reads (templates)
    // come within a second of the unlock on a loopback link.
    for (let last = -1, t = Date.now(); Date.now() - t < 15000;) { const k = n.proxy.log.seen.length; if (k === last) break; last = k; await p.waitForTimeout(2000); }
    const out = { data: n.proxy.log.seen.filter((k) => k.startsWith('GET /api/data/')), reads: noteReads(n) }; await ctx.close(); return out; };
  const on = await seq(N.on), off = await seq(N.off);
  // Sorted: the app sends some reads at once (context-prefix, ocr-prompt, journal), so their arrival order at the proxy
  // is a race (Chromium on the Mac mini, 1 run of 4, 2026-12-16); the count and the names are the claim.
  const sorted = (a) => [...a].sort();
  assert.deepEqual(sorted(off.data), sorted(on.data), 'the same data reads: the tag adds no request and drops none');
  assert.ok(off.reads.length >= 1 && off.reads.every((a) => a.status === 200 && a.bytes > 0), `switch off: full answers (${JSON.stringify(off.reads)})`);
  assert.ok(on.reads.some((a) => a.status === 304), 'switch on: the 304 (the treatment really differs)');
});
