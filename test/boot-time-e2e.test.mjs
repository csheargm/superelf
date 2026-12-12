// Boot time（启动时间）— owner 2026-12-11: "superelf takes longer to load since v5.62". Navigation to the
// Journal's note visible (text and ink drawn), in a REAL browser, on a throwaway root with a realistic store:
// 30 notes, the open one 120 pages of dense ink. The budget is the v5.61.0 time measured with this same file
// (docs/adr/0056 "Boot"), plus headroom for a busy CI box. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// Recipe for the before/after numbers: run this file in a v5.61.0 worktree and in main; it prints each run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir, port } from './helpers-note-link.mjs';

// MEASURED 2026-12-11 with this file (M-series Mac, local node, 30 notes, open note 120 dense pages, 3 runs):
// v5.61.1 median 348-371 ms Chromium, 500-603 ms WebKit. BASE_MS is the slower engine's. Budget 1.5x on a
// dev machine; shared CI runners run ~5x slower (note-revisit-e2e), so CI holds 5x. v5.62.1 with unsynced ink and
// a slow node took over 30 s (the read waited on the sync), far past either.
const BASE_MS = Number(process.env.PA_BOOT_BASE_MS) || 600;
const BUDGET_MS = Math.round(BASE_MS * (process.env.CI ? 5 : 1.5));
const RUNS = 3;

const r4 = (n) => Math.round(n * 1e4) / 1e4;
const page = (id, k) => ({ id, created: 1, updated: 2, pageHtml: k ? '' : '<div>BOOT-NOTE</div>', images: [],
  strokes: Array.from({ length: 40 }, (_, s) => ({ c: '#222', w: 0.002, p: Array.from({ length: 60 }, (_, i) => [r4(0.1 + i / 100), r4(0.05 + s / 50 + Math.sin(i) / 200), 0.5]) })) });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const now = Date.now(), entries = [];
  for (let n = 0; n < 30; n++) {
    const id = 'boot' + n, pages = n === 0 ? 120 : 3;
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, pages: Array.from({ length: pages }, (_, k) => page(`${id}-p${k}`, k)) }));
    entries.push({ id, title: '', created: now - n * 86400000, updated: now - n * 60000, preview: '' });
  }
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries }));
}

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

async function bootOnce(shared = null) {
  const ctx = shared || await newContext(); const p = await ctx.newPage();
  const t0 = Date.now();
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });   // eslint-disable-line no-undef
  await p.evaluate(() => openApp('owner', 'notes', 'Journal'));   // eslint-disable-line no-undef
  let frame = null;
  for (let i = 0; i < 400 && !frame; i++) { frame = p.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await p.waitForTimeout(25); }
  assert.ok(frame, 'the Journal frame loaded');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer') && document.querySelector('.pan-textlayer').textContent.includes('BOOT-NOTE')
    && !document.querySelector('.pan-lock.on'), null, { timeout: 30000 });
  const ms = Date.now() - t0;
  if (shared) { await frame.evaluate(() => { pad.addPage(); return pad.flush(); }); await p.close(); }   // eslint-disable-line no-undef -- an edit left on this device for the next boot
  else await ctx.close();
  return ms;
}

test(`boot to the first note visible stays within ${BUDGET_MS} ms (v5.61.0 measured ${BASE_MS} ms)`, { skip, timeout: 240000 }, async () => {
  const times = []; for (let i = 0; i < RUNS; i++) times.push(await bootOnce());
  times.sort((a, b) => a - b);
  const median = times[Math.floor(RUNS / 2)];
  console.log(`# boot ms (${process.env.PA_E2E_ENGINE || 'chromium'}): ${times.join(', ')}; median ${median}`);
  assert.ok(median <= BUDGET_MS, `median boot ${median} ms is over the ${BUDGET_MS} ms budget`);
});

// The owner's case: this device holds unsynced ink from the last visit and the node is slow to take it. The
// first note must still show at once: no sync, flush or local-store scan stands in front of it.
test(`with unsynced ink on the device and a slow node, boot still stays within ${BUDGET_MS} ms`, { skip, timeout: 240000 }, async () => {
  const ctx = await newContext();
  await ctx.addInitScript(() => { const f = window.fetch; window.fetch = async (u, o) => {   // the node takes 8 s to answer a page sync
    if (String(u).includes('/api/save-pages')) await new Promise((x) => setTimeout(x, 8000)); return f(u, o); }; });
  const times = []; for (let i = 0; i < RUNS + 1; i++) times.push(await bootOnce(ctx));
  const later = times.slice(1).sort((a, b) => a - b), median = later[Math.floor(later.length / 2)];
  console.log(`# boot ms with unsynced ink (${process.env.PA_E2E_ENGINE || 'chromium'}): ${times.join(', ')}; median after the first ${median}`);
  await ctx.close();
  assert.ok(median <= BUDGET_MS, `median boot ${median} ms is over the ${BUDGET_MS} ms budget`);
});
