// 笔落下时画面不动 · Scroll view: when the Pencil touches a page, the view and every page in view stay exactly as they are
// (owner iPad video 2026-12-13, v5.66.6). A Pencil tap on the lower page, another day, opened that day, and the pen's lift
// then let follow() open the day under the middle again: the pages swapped at every tap. The pen here is a TRUSTED pen
// (Chromium's input layer, CDP): the lift bookkeeping (up, follow) ignores synthetic events, so a synthetic pen cannot
// show this bug. Throwaway root (helpers-note-link), never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { skipIf } from './helpers-skip.mjs';

const Y = new Date().getFullYear(), at = (m, d) => new Date(Y, m - 1, d, 8).getTime();
const tooEarly = Date.now() < at(1, 4) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
// The trusted pen is a CDP session, which only Chromium has: a WebKit run (PA_E2E_ENGINE=webkit) skips this, never fails it.
const eng = process.env.PA_E2E_ENGINE || 'chromium';
const noCdp = skipIf(eng !== 'chromium', 'other-engine', `the trusted pen needs a Chromium CDP session; this run is PA_E2E_ENGINE=${eng}`);
const ink = [{ t: 'pen', c: '#000', w: 0.006, p: [[0.1, 0.12, 0.6], [0.5, 0.2, 0.6], [0.9, 0.3, 0.6]] }];
const NOTES = [1, 2, 3].map((n) => ({ id: 'still' + n, created: at(1, n), updated: at(1, n) + 1,
  pages: [{ id: 'sp' + n, strokes: ink, images: [], pageHtml: `<div>DAY${n}-TEXT</div>` }] }));
const FOLLOW_MS = 1500;   // > IDLE_MS (120) + DAY_IDLE_MS (400) + one day open (~600 ms measured): any follow() has run
const PIXEL_DIFF = 64;    // a channel difference a person sees; live-vs-picture anti-aliasing of rules and ink edges measured <= 56
const MAX_CHANGED = 0.001; // measured 0.000% over 64 after the fix (Chromium, 1032 px); a swapped page changes most of the clip
// Share of pixels that differ visibly between two PNG screenshots, decoded by the page itself (no PNG library).
const changedShare = (f, a, b) => f.evaluate(async ([a, b, lim]) => {
  const img = async (s) => { const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const A = await img(a), B = await img(b); let n = 0;
  for (let i = 0; i < A.length; i += 4) if (Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])) > lim) n++;
  return n / (A.length / 4); }, [a.toString('base64'), b.toString('base64'), PIXEL_DIFF]);
const onDisk = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write */ } };
before(async () => { if (skip || noCdp || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

test('iPad: Pencil strokes on the lower page (another day) change nothing above them, and no day swaps back', { skip: skip || noCdp || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /DAY3-TEXT/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 15000 });
  await drawMode(f); await f.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  // Day 2 fills the middle of the view; day 3's top shows in the lowest fifth. The view settles on day 2.
  await f.evaluate((k) => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(),
    r = document.querySelector(`canvas.pans-pg[data-key="${k}:0"]`).getBoundingClientRect(); st.scrollTop += r.bottom - (sr.top + sr.height * 0.8); }, NOTES[1].created);
  await f.waitForFunction(() => /DAY2-TEXT/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 10000 });
  await new Promise((r) => setTimeout(r, FOLLOW_MS));
  // The app runs in a frame: its offset in the page turns frame coordinates into the page coordinates CDP takes.
  const off = await p.evaluate(() => { const fr = document.querySelector('iframe'); if (!fr) return { x: 0, y: 0 }; const r = fr.getBoundingClientRect(); return { x: r.left, y: r.top }; });
  const geo = { ...await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: sr.left, y: sr.top, w: sr.width, h: sr.height }; }), ox: off.x, oy: off.y };
  const clip = { x: geo.ox + geo.x, y: geo.oy + geo.y, width: geo.w, height: Math.floor(geo.h * 0.75) };   // day 2: everything above day 3
  const top0 = await f.evaluate(() => document.querySelector('.pan-stage').scrollTop), shot0 = await p.screenshot({ clip });
  const cdp = await ctx.newCDPSession(p), y = geo.oy + geo.y + geo.h * 0.9;
  const pen = (type, x) => cdp.send('Input.dispatchMouseEvent', { type, x: geo.ox + x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
  for (let k = 0; k < 3; k++) {   // stroke 1 opens day 3; strokes 2 and 3 write on it
    const x0 = 200 + k * 150;
    const full = { x: clip.x, y: clip.y, width: clip.width, height: geo.h };
    if (k === 1 && process.env.PEN_SHOTS) fs.writeFileSync(process.env.PEN_SHOTS + '-before.png', await p.screenshot({ clip: full }));
    await pen('mousePressed', x0); for (const dx of [10, 20, 30, 40, 50, 60]) await pen('mouseMoved', x0 + dx);
    if (k === 1 && process.env.PEN_SHOTS) fs.writeFileSync(process.env.PEN_SHOTS + '-during.png', await p.screenshot({ clip: full }));
    await pen('mouseReleased', x0 + 60);
    await new Promise((r) => setTimeout(r, FOLLOW_MS));
    assert.match(await f.evaluate(() => document.querySelector('.pan-textlayer').textContent), /DAY3-TEXT/, `stroke ${k + 1}: the day written on stays open (no swap back)`);
    assert.equal(await f.evaluate(() => document.querySelector('.pan-stage').scrollTop), top0, `stroke ${k + 1}: the view did not move`);
    const sh = await p.screenshot({ clip }); if (k === 1 && process.env.PEN_SHOTS) fs.writeFileSync(process.env.PEN_SHOTS + '-after.png', await p.screenshot({ clip: { ...clip, height: geo.h } }));
    const share = await changedShare(f, shot0, sh);
    assert.ok(share < MAX_CHANGED, `stroke ${k + 1}: the page above the nib shows what it showed (${(share * 100).toFixed(3)}% changed)`);
  }
  await waitFor(() => { const n = onDisk('still3'); return n && n.pages[0].strokes.length === 3; }, 'strokes 2 and 3 saved on day 3 (the lower page)', { timeoutMs: 15000 });
  // KNOWN LIMIT (docs/TODO.md): the FIRST press on another day's page opens that day and draws nothing (route, ADR 0054).
  assert.equal(onDisk('still2').pages[0].strokes.length, 1, 'day 2 (above) got no ink');
  await ctx.close();
});
