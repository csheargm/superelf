// Bible controls found broken by the press-every-control run (2026-12-14), end to end in a REAL browser (R6): the
// real web.mjs on a throwaway root (never the live node), the real shell and the SHIPPED Bible (shared-apps/bible).
// Each test presses the control the way a user does at the viewport where it failed, and checks what the user sees.
// PA_E2E_ENGINE=webkit runs it in WebKit (iPad / iPhone Safari's engine). [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

let port, web, browser, root;
const SLUG = 'bible';
const NOTES = () => path.join(root, 'workspace', 'data', SLUG, 'notes');
const IPAD = { portrait: { width: 820, height: 1180 }, landscape: { width: 1180, height: 820 } };
const PHONE = { width: 390, height: 844 };
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'bible', f), path.join(d, f));
  fs.mkdirSync(NOTES(), { recursive: true });
  web = startWeb(root); await waitReady(port, { timeoutMs: 60000 });   // a loaded CI or dev machine boots slowly; still bounded (R19)
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

// tips:false marks every first-use tip seen (tipsSeen lives on this throwaway server, so the tip test runs FIRST).
async function open(viewport, { touch = true, tips = false, setup } = {}) {
  for (const f of fs.readdirSync(NOTES())) fs.rmSync(path.join(NOTES(), f), { force: true, recursive: true });   // each run starts with no notes
  if (setup) setup();
  const ctx = await browser.newContext({ viewport, hasTouch: touch });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp(UID, s, s), SLUG);
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
  if (!tips) await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: [...new Set(['app-own-bar', 'settings-openAi', ...PATips.registered().map((t) => t.id)])] }));
  return { ctx, page, frame };
}
async function gotoChapter(frame, b, c) {
  await frame.evaluate(([bi, ch]) => { bookIdx = bi; chapter = ch; document.getElementById('book-sel').value = bi; return load(); }, [b, c]);
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING);
}
const shot = (page, name) => process.env.PA_SHOT_DIR ? page.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `press-${name}.png`) }) : null;   // for a person to look at (R17)
// The note window as the user sees it: the rail's slot is visible and has a real size.
const noteWin = (frame) => frame.evaluate(() => { const w = rail && rail.win('note'), el = w && w.el, r = el && el.getBoundingClientRect();
  return { open: !!(rail && rail.isOpen() && !rail.isCollapsed('note')), w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0, scope: _drawScope }; });

// (4) iPhone: a first-use tip (z 2147483000) painted over the save/load-failure notice (z 2000), whose CSS says it must
// beat every layer; a tap on the notice closed the tip and left the warning up. FIRST in this file: the other tests mark
// every tip seen, and tipsSeen lives on this throwaway server.
test('iPhone: a first-use tip never covers the failure notice; a tap on the notice dismisses it', { skip, timeout: 120000 }, async () => {
  const broken = () => fs.writeFileSync(path.join(NOTES(), '43-3.json'), '{"notes":{"v1":');   // John 3 (the boot chapter) unreadable
  const { ctx, page, frame } = await open(PHONE, { tips: true, setup: broken });
  try {
    await frame.waitForFunction(() => document.querySelector('#pa-notice.on') && document.querySelector('.pat-tip.on'), null, { timeout: 15000 });
    await frame.evaluate(() => PATips.whenIdle());
    // The tip may be placed before the chapter's load fails; it is re-placed off the notice once that shows.
    await frame.waitForFunction(() => { const r = document.getElementById('pa-notice').getBoundingClientRect(), tip = document.querySelector('.pat-tip.on'), t = tip && tip.getBoundingClientRect();
      return !t || t.right <= r.left || t.left >= r.right || t.bottom <= r.top || t.top >= r.bottom; }, null, { timeout: 5000 }).catch(() => { /* measured and reported just below */ });
    const seen = await frame.evaluate(() => { const n = document.getElementById('pa-notice'), r = n.getBoundingClientRect();
      const tip = document.querySelector('.pat-tip.on'), t = tip.getBoundingClientRect();
      const pts = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5]].map(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
      return { text: n.textContent, tip: tip.textContent, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        onTop: pts.every((e) => e && n.contains(e)), overlap: !(t.right <= r.left || t.left >= r.right || t.bottom <= r.top || t.top >= r.bottom) }; });
    assert.match(seen.text, /[\u4e00-\u9fff]/, `the notice is in 中文: ${seen.text}`);
    assert.match(seen.text, /[A-Za-z]{3}/, `and in English: ${seen.text}`);
    assert.ok(seen.inView, 'the notice is inside the phone screen');
    assert.ok(seen.onTop, `nothing paints over the notice (the tip "${seen.tip}" is ${seen.overlap ? 'over it' : 'beside it'})`);
    assert.equal(seen.overlap, false, 'the tip is placed off the notice, so both can be read');
    await shot(page, 'notice-tip-phone');
    const nb = await frame.locator('#pa-notice').boundingBox();
    await page.touchscreen.tap(nb.x + nb.width / 2, nb.y + nb.height / 2);
    await frame.waitForFunction(() => !document.querySelector('#pa-notice.on'), null, { timeout: 5000 });
  } finally { await ctx.close(); }
});

// (1, HIGH) iPad: ☰ → 新笔记 · New note set a new note's key but never revealed the rail's note window (it starts
// collapsed), so the tap showed nothing. openDrawFull reveals it; openNewDrawNote did not.
for (const [name, viewport] of Object.entries(IPAD)) {
  test(`iPad ${name}: ☰ → 新笔记 · New note opens a new note in a visible window`, { skip, timeout: 120000 }, async () => {
    const { ctx, page, frame } = await open(viewport);
    try {
      await gotoChapter(frame, 42, 3);
      assert.equal(await frame.evaluate(() => !!rail), true, 'the iPad has the rail');
      await frame.locator('#log-btn').evaluate((b) => b.click());   // ☰ (the bar may be tucked away; its handler is the control)
      const nw = frame.locator('.pac-dnew2:visible');
      await nw.waitFor({ state: 'visible' });
      assert.match(await nw.getAttribute('title'), /新笔记 · New note/);
      await nw.tap();
      await frame.waitForFunction(() => rail.isOpen() && !rail.isCollapsed('note'), null, { timeout: 5000 });
      const w = await noteWin(frame);
      assert.ok(w.open && w.w > 100 && w.h > 100, `the note window shows: ${JSON.stringify(w)}`);
      assert.match(w.scope, /^free-\d{10,}$/, 'it is a NEW note, not the chapter note');
      assert.equal(await frame.locator('#top-note').getAttribute('aria-pressed'), 'true', 'the top-bar Note shows pressed');
      await shot(page, `newnote-${name}`);
    } finally { await ctx.close(); }
  });
}

// (2) A note open in the iPad's rail survives a resize across the split gate (Split View, a rotation into a narrow
// window) and back. The rail's own gate watcher closed its windows in the same fan-out, before the app's swap read
// whether the note was open, so the swap saw it closed and did not reopen it.
test('iPad: an open note stays open across the split gate and back', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open(IPAD.landscape);
  try {
    await gotoChapter(frame, 42, 3);
    await frame.locator('#top-note').tap();
    await frame.waitForFunction(() => rail.isOpen() && !rail.isCollapsed('note'));
    const settled = async (wide) => { await frame.waitForFunction((w) => _wide === w, wide, { timeout: 15000 }); await frame.evaluate(() => _swapping); };
    await page.setViewportSize({ width: 700, height: 1000 });   // under the gate: no rail, the note is full screen
    await settled(false);
    assert.equal(await frame.evaluate(() => !!rail), false, 'no rail under the gate');
    assert.equal(await frame.evaluate(() => drawPad.isOpen()), true, 'the note is still open, full screen');
    await shot(page, 'gate-narrow');
    await page.setViewportSize(IPAD.portrait);                  // back over the gate: the rail again, the note in it
    await settled(true);
    const w = await noteWin(frame);
    assert.ok(w.open && w.w > 100 && w.h > 100, `the note is open in its window again: ${JSON.stringify(w)}`);
    await shot(page, 'gate-wide');
  } finally { await ctx.close(); }
});

// (3) iPhone: a #bible= passage link in the note did nothing on a finger tap. In Text mode the phone's typing view
// took the tap and only a note link opened on a plain tap (an app's place link wanted ⌘/Ctrl); in Draw mode the
// phone's finger-draw default turned the tap into ink. The tap must open the passage in the reader.
for (const mode of ['text', 'draw']) {
  test(`iPhone, ${mode} mode: a finger tap on a #bible= link opens the passage`, { skip, timeout: 120000 }, async () => {
    const { ctx, page, frame } = await open(PHONE);
    try {
      // Its own chapter per mode: the text run saved John 14, and that file deleted under the running node left the
      // draw run's John 14 note "Could not open", so the tap hit the lock (integration 2026-12-14, failed 2 in 3).
      const ch = mode === 'text' ? 14 : 13;
      await gotoChapter(frame, 42, ch);
      await frame.locator('#top-note').tap();
      await frame.waitForFunction(() => drawPad.isOpen());
      assert.equal(await frame.evaluate(() => insertPassage('John 15:5').then((r) => r.ok)), true, 'the passage is in the note');
      const link = frame.locator('.pan-textlayer a[href="#bible=42.15.5"]');
      await link.waitFor();
      assert.match(await link.innerText(), /约翰福音 15:5 · John 15:5/);
      if (mode === 'draw') {
        await frame.locator('.panf-mode').tap();
        await frame.waitForFunction(() => getComputedStyle(document.querySelector('.pan-textlayer')).pointerEvents === 'none');   // Draw: ink takes the finger
        assert.equal(await frame.locator('.pan-fingerbtn').first().getAttribute('aria-pressed'), 'true', 'the phone draws with the finger (its default)');
      }
      const bb = await link.boundingBox();
      assert.ok(bb && bb.width > 0 && bb.y >= 0 && bb.y + bb.height <= PHONE.height, `the link is on screen: ${JSON.stringify(bb)}`);
      await page.touchscreen.tap(bb.x + Math.min(bb.width / 2, 30), bb.y + bb.height / 2);
      await frame.waitForFunction(() => bookIdx === 42 && chapter === 15 && document.querySelector('#verses .verse[data-n="5"].pbp-flash'), null, { timeout: 8000 });
      assert.equal(await frame.evaluate(() => drawPad.isOpen()), false, 'the phone note steps aside to show the text');
      assert.equal(await frame.locator('.pnt-edit:not([hidden])').count(), 0, 'the typing view did not open');
      const v = await frame.locator('#verses .verse[data-n="5"]').boundingBox();
      assert.ok(v && v.y >= 0 && v.y < PHONE.height, 'verse 5 is on screen');
      await shot(page, `link-${mode}`);
      if (mode === 'draw') {   // the tap's finger-draw dot is dropped, never saved
        const f = path.join(NOTES(), `43-${ch}.json`), read = () => { try { return readNoteJson(f); } catch { return null; /* not synced yet */ } };
        await frame.evaluate(() => drawPad.flush());
        for (let i = 0; i < 150 && !JSON.stringify(read() || '').includes('#bible=42.15.5'); i++) await page.waitForTimeout(100);
        await page.waitForTimeout(1000);   // a harness node syncs a page every 150 ms: a later sync would carry a dot too
        const pages = read().draws.general.pages;
        assert.deepEqual(pages.map((p) => p.strokes.length), [0], 'no ink was left by the tap');
      }
    } finally { await ctx.close(); }
  });
}
