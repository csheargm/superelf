// 上下滚动 与 卷页 / 横屏双页 互斥 · Owner iPad (2026-12-15): "When two pages in landscape is selected, the scroll up and down
// instead of flipping checkbox should not be selected." and later: Scroll and Page turn "should be mutually exclusive".
// "Page turn: Curl" and "Two pages" act only in the flip view (note-spread active() needs !scroll; the scroll view turns no
// page), so each excludes "Scroll up and down instead of flipping" in the ⚙ sheet, at once, before Save: ticking Curl or Two
// pages unticks Scroll; ticking Scroll unticks both; unticking Curl or Two pages changes no other box. Scroll is this
// device's, Curl and Two pages the account's: a change to Scroll writes only Scroll (a phone that scrolls leaves the iPad's
// Curl and Two pages alone), so unticking Scroll shows their stored values again, as the toolbar's Flip does. Stored prefs
// are not migrated: stored on together, the note scrolls (Scroll wins), the sheet shows that winner and writes nothing.
// Driven by touch and by the keyboard (Space on the box). The Bible note shares the sheet (no book: no Curl, no Two pages).
// Real web.mjs on a throwaway root, generated notes, never live data. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium, setup, teardown, newContext, openJournal, notesDir, showTopBar } from './helpers-note-link.mjs';
import { ROOT } from './helpers-app.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

const IPAD = { viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 };   // iPad Air landscape
const SHOW_MS = 15000;   // the first spread after an open, as note-spread-e2e
const pg = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>`, created: 1, updated: 1 });
function seed() {   // one note of four pages, today: a spread has two pages to show
  const d = notesDir(), t = Date.now(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'entry-n1.json'), JSON.stringify({ v: 2, id: 'n1', created: t, updated: t, template: 'plain', pages: [pg('p1', 'P1'), pg('p2', 'P2'), pg('p3', 'P3'), pg('p4', 'P4')] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'n1', title: '', created: t, updated: t + 1, preview: '', pc: 4 }] }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

async function tapIn(p, f, sel) { const g = await f.locator(sel).first().boundingBox(), b = await p.locator('#fr').boundingBox();
  await p.touchscreen.tap(b.x + g.x + g.width / 2, b.y + g.y + g.height / 2); }
async function openSettings(p, f) {
  await showTopBar(f); await tapIn(p, f, '.pag-gear');
  await f.waitForFunction(() => document.querySelector('.pag-ov.on') && !document.querySelector('.pag-ov.on .pag-go').disabled, null, { timeout: 8000 });
}
async function closeWith(p, f, sel) {
  await f.evaluate(() => window.PAAppPrefs.whenIdle());
  await tapIn(p, f, sel);
  await f.waitForFunction(() => !document.querySelector('.pag-ov.on'), null, { timeout: 8000 });
  await f.evaluate(() => window.PAAppPrefs.whenIdle()); await p.waitForTimeout(400);   // the shell's prefs push lands
}
const SAVE = '.pag-ov.on .pag-go', CANCEL = '.pag-ov.on .pag-btn:not(.pag-go)';
async function reopen(p) { const f = await openJournal(p, { touch: true }); await f.evaluate(() => { if (window.PATips) PATips.dismiss(); }); return f; }
const scrolling = (f) => f.evaluate(() => document.querySelector('.pan').classList.contains('pans-on'));
const stored = (p, k) => p.evaluate((k) => ((ME.appPrefs || {}).notes || {})[k], k);   // the shell's copy of what the server holds
// What is stored: Scroll is this device's (the shell's localStorage, web/index.html kind 'pref'); Curl and Two pages are app prefs.
const storedThree = (p) => p.evaluate(() => { const a = (ME.appPrefs || {}).notes || {}; return [localStorage.getItem('pa_notescroll') === '1', a.pageTurn, a.spread]; });
// Two pages side by side: the partner page's picture beside the live page, the same width, not overlapping.
const spreadShown = (f) => f.waitForFunction(() => { const x = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
  if (!x || x.style.display === 'none' || document.querySelector('.pan').classList.contains('pans-on')) return false;
  const a = ink.getBoundingClientRect(), b = x.getBoundingClientRect();
  return b.width > 300 && Math.abs(a.width - b.width) < 2 && (b.left > a.right || b.right < a.left); }, null, { timeout: SHOW_MS });

const three = (f) => f.evaluate(() => ['noteScroll', 'pageTurn', 'spread'].map((id) => document.querySelector('.pag-ov.on .pag-dev-' + id).checked));
const tapBox = (p, f, id) => tapIn(p, f, '.pag-ov.on .pag-dev-' + id);
// Sets the three boxes through the sheet (each tick applies at once, as every device row does) and closes it with Cancel.
async function setThree(p, f, want) {
  await openSettings(p, f);
  for (const [i, id] of ['noteScroll', 'pageTurn', 'spread'].entries()) if ((await three(f))[i] !== want[i]) await tapBox(p, f, id);
  assert.deepEqual(await three(f), want, `control: the sheet reaches ${want}`);
  await closeWith(p, f, CANCEL);
}
// The state the owner was in: Scroll on (so Curl and Two pages off), the note scrolling. A tick on Scroll writes only Scroll,
// so Curl and Two pages are first stored off through their own boxes.
async function scrollOn(p) {
  let f = await reopen(p); await setThree(p, f, [false, false, false]); await setThree(p, f, [true, false, false]);
  f = await reopen(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on'), null, { timeout: 8000 });
  assert.notEqual(await stored(p, 'spread'), true, 'control: Two pages starts stored off');
  return f;
}
// After the tick: Save, reload; Scroll stays off, Two pages on, and the note shows the spread in the flip view.
async function saveAndCheck(p, f) {
  await closeWith(p, f, SAVE);
  assert.equal(await stored(p, 'spread'), true, 'Two pages is stored on');
  assert.equal((await storedThree(p))[0], false, 'Scroll is stored off');
  assert.equal(await scrolling(f), false, 'the open note left the scroll view');
  await spreadShown(f);
  f = await reopen(p);
  assert.equal(await scrolling(f), false, 'after a reload: still the flip view (Scroll stayed off)');
  await spreadShown(f);
  await openSettings(p, f);
  assert.deepEqual(await three(f), [false, false, true], 'after a reload the sheet shows Scroll off, Curl off, Two pages on');
  await closeWith(p, f, CANCEL);
}

test('iPad landscape, touch: ticking Two pages unticks Scroll in the sheet before Save; Save and a reload keep it; the spread shows', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    const f = await scrollOn(p);
    await openSettings(p, f);
    assert.deepEqual(await three(f), [true, false, false], 'control: the sheet opens with Scroll on, Curl and Two pages off');
    await tapBox(p, f, 'spread');
    assert.deepEqual(await three(f), [false, false, true], 'the tick on Two pages unticks Scroll at once, before Save');
    await saveAndCheck(p, f);
  } finally { await ctx.close(); }
});

test('iPad landscape, keyboard: Space on the Two pages box unticks Scroll the same way', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    const f = await scrollOn(p);
    await openSettings(p, f);
    await f.focus('.pag-ov.on .pag-dev-spread'); await p.keyboard.press('Space');
    await f.waitForFunction(() => document.querySelector('.pag-ov.on .pag-dev-spread').checked, null, { timeout: 4000 });
    assert.deepEqual(await three(f), [false, false, true], 'Space on Two pages unticks Scroll at once, before Save');
    await saveAndCheck(p, f);
  } finally { await ctx.close(); }
});

test('touch: ticking Page turn: Curl unticks Scroll before Save; Save and a reload keep Curl in the flip view', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    let f = await scrollOn(p);
    await openSettings(p, f);
    await tapBox(p, f, 'pageTurn');
    assert.deepEqual(await three(f), [false, true, false], 'the tick on Curl unticks Scroll at once, before Save');
    await closeWith(p, f, SAVE);
    assert.deepEqual((await storedThree(p)).slice(0, 2), [false, 'curl'], 'stored: Scroll off, Curl');
    assert.equal(await scrolling(f), false, 'the open note left the scroll view');
    f = await reopen(p);
    assert.equal(await scrolling(f), false, 'after a reload: the flip view');
    await openSettings(p, f);
    assert.deepEqual(await three(f), [false, true, false], 'after a reload the sheet shows Curl on, Scroll off');
    await closeWith(p, f, CANCEL);
  } finally { await ctx.close(); }
});

test('touch and keyboard: ticking Scroll unticks Curl and Two pages in the sheet, writes only Scroll; Save; the note scrolls', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    for (const how of ['touch', 'keyboard']) {
      let f = await reopen(p); await setThree(p, f, [false, true, true]);
      f = await reopen(p); await openSettings(p, f);
      if (how === 'touch') await tapBox(p, f, 'noteScroll');
      else { await f.focus('.pag-ov.on .pag-dev-noteScroll'); await p.keyboard.press('Space'); }
      assert.deepEqual(await three(f), [true, false, false], `${how}: the tick on Scroll unticks Curl and Two pages at once, before Save`);
      await closeWith(p, f, SAVE);
      await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on'), null, { timeout: 8000 });
      assert.deepEqual(await storedThree(p), [true, 'curl', true], `${how}: stored Scroll on; the account's Curl and Two pages untouched`);
      if (how === 'keyboard') {   // unticking Scroll brings the stored Curl and Two pages back, as the toolbar's Flip does
        f = await reopen(p); await openSettings(p, f); await tapBox(p, f, 'noteScroll');
        assert.deepEqual(await three(f), [false, true, true], 'unticking Scroll shows the stored Curl and Two pages again');
        await closeWith(p, f, CANCEL);
      }
    }
  } finally { await ctx.close(); }
});

// Every order of the three boxes: each of the 27 three-tap sequences never shows Scroll with Curl or Two pages; a tick keeps
// the ticked box on; unticking Curl or Two pages changes no other box; every step matches the model (Scroll shown alone,
// else the account's Curl and Two pages; a change to Scroll writes only Scroll).
test('every order of taps on the three boxes ends in a consistent state; an untick of Curl or Two pages changes no other box', { skip, timeout: 300000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  const IDS = ['noteScroll', 'pageTurn', 'spread'];
  try {
    let f = await reopen(p); await setThree(p, f, [false, true, true]);
    f = await reopen(p); await openSettings(p, f);
    let scroll = false; const acc = [true, true];   // the model: this device's Scroll, the account's Curl and Two pages
    const shown = () => (scroll ? [true, false, false] : [false, acc[0], acc[1]]);
    for (const a of IDS) for (const b of IDS) for (const c of IDS) {
      for (const id of [a, b, c]) {
        const was = await three(f), i = IDS.indexOf(id), seq = `${a}>${b}>${c} at ${id}`;
        assert.deepEqual(was, shown(), `${seq}: the sheet matches the model before the tap`);
        await tapBox(p, f, id);
        if (i === 0) scroll = !scroll; else if (was[i]) acc[i - 1] = false; else { scroll = false; acc[i - 1] = true; }
        const now = await three(f);
        assert.ok(!(now[0] && (now[1] || now[2])), `${seq}: Scroll never shows with Curl or Two pages (${now})`);
        assert.equal(now[i], !was[i], `${seq}: the tapped box flipped`);
        if (i > 0 && was[i]) assert.deepEqual(now.filter((_, k) => k !== i), was.filter((_, k) => k !== i), `${seq}: an untick of Curl or Two pages changes no other box`);
        assert.deepEqual(now, shown(), `${seq}: the sheet matches the model after the tap`);
      }
    }
    await closeWith(p, f, CANCEL);
    const st = await storedThree(p);
    assert.deepEqual(st, [scroll, acc[0] ? 'curl' : 'slide', acc[1]], 'stored: exactly the model');
  } finally { await ctx.close(); }
});

// Review 2026-12-15 (cross-device): Scroll is per device, Curl and Two pages are on the account. The iPad uses Curl and Two
// pages; the phone ticks Scroll in its sheet and saves. The server keeps Curl and Two pages; the iPad, reloaded, still
// shows the spread and its sheet Curl and Two pages on; the phone scrolls.
test('cross-device: ticking Scroll on a phone leaves the iPad its Curl and Two pages (server, sheet, spread)', { skip, timeout: 240000 }, async () => {
  const cA = await newContext(IPAD), cB = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const a = await cA.newPage(), b = await cB.newPage();
  const server = (pg) => pg.evaluate(async () => { const r = await api('/api/profile'); const j = await r.json(); const n = (j.appPrefs || {}).notes || {}; return [n.pageTurn, n.spread]; });
  try {
    let fa = await reopen(a); await setThree(a, fa, [false, false, false]); await setThree(a, fa, [false, true, true]);   // off, then on: both written
    assert.deepEqual(await server(a), ['curl', true], 'control: the account holds Curl and Two pages');
    let fb = await reopen(b); await openSettings(b, fb);
    assert.deepEqual(await three(fb), [false, true, true], 'control: the phone sheet shows the account\'s Curl and Two pages');
    await tapBox(b, fb, 'noteScroll');
    assert.deepEqual(await three(fb), [true, false, false], 'the phone sheet: Scroll alone at once');
    await closeWith(b, fb, SAVE);
    await fb.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on'), null, { timeout: 8000 });
    assert.deepEqual(await server(b), ['curl', true], 'the server still holds Curl and Two pages after the phone saved Scroll');
    fa = await reopen(a);
    assert.equal(await scrolling(fa), false, 'the iPad: still the flip view');
    await spreadShown(fa);
    await openSettings(a, fa);
    assert.deepEqual(await three(fa), [false, true, true], 'the iPad sheet: Curl and Two pages still on, Scroll off');
    await closeWith(a, fa, CANCEL);
  } finally { await cA.close(); await cB.close(); }
});

// An existing user whose stored prefs hold Scroll on with Curl and Two pages on (set with the pad's own switches, as the
// toolbar's Scroll / Flip switch does): nothing migrates; the note scrolls (Scroll wins today); the sheet shows Scroll on,
// the other two off, and writes nothing until a box is changed.
test('stored Scroll with Curl and Two pages: the note scrolls, the sheet shows Scroll alone, nothing is written', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    let f = await reopen(p); await setThree(p, f, [false, true, true]);
    await f.evaluate(() => { const b = document.querySelector('.pans-cb'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
    await f.evaluate(() => window.PAAppPrefs.whenIdle()); await p.waitForTimeout(400);
    const before = await storedThree(p);
    assert.deepEqual(before, [true, 'curl', true], 'control: all three stored on');
    f = await reopen(p);
    await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on'), null, { timeout: 8000 });
    await openSettings(p, f);
    assert.deepEqual(await three(f), [true, false, false], 'the sheet shows the winner: Scroll on, Curl and Two pages off');
    await closeWith(p, f, SAVE);
    assert.deepEqual(await storedThree(p), before, 'opening and saving the sheet wrote nothing');
    await setThree(p, f, [false, false, false]);   // leave the device paged for the next test
  } finally { await ctx.close(); }
});

// The Bible note shares the Settings sheet and the Scroll row, but it has no book: no Curl row, no Two pages row, nothing to
// untick; its Scroll host still turns the view on and off through the same shared hosts.
test('the Bible note: Settings has the Scroll row, no Curl and no Two pages row; its Scroll switch still works', { skip, timeout: 120000 }, async () => {
  const port = await freePort(), root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(d, { recursive: true });
  for (const n of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace.example', 'apps', 'bible', n), path.join(d, n));
  const web = startWeb(root); let browser = null;
  try {
    await waitReady(port); browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
    await page.evaluate(() => openApp(UID, 'bible', 'bible'));
    let frame = null;
    for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((x) => x.url().includes('/app/owner/bible/')) || null; if (!frame) await page.waitForTimeout(50); }
    assert.ok(frame, 'bible frame loaded');
    await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad, null, { timeout: 20000 });
    const rows = await frame.evaluate(() => {
      const shown = PASettingsRows.DEVICE_ROWS.filter((r) => { const h = r.host(); return !!(h && h.get && h.set); }).map((r) => r.id);
      const flips = [];   // the shared host with no Curl or Two pages box to untick: Scroll on, then off
      for (const v of [true, false]) { PANoteDevice.noteScroll.set(v); flips.push(PANoteDevice.noteScroll.get()); }
      return { shown, flips, scrollBox: !!document.querySelector('.pans-cb'), spreadBox: !!document.querySelector('.pnsp-cb'), curlBox: !!document.querySelector('.pnb-curlcb') };
    });
    assert.ok(rows.scrollBox && rows.shown.includes('noteScroll'), `the Bible note shows the Scroll row (${rows.shown})`);
    assert.ok(!rows.spreadBox && !rows.shown.includes('spread'), `the Bible note has no Two pages row (${rows.shown})`);
    assert.ok(!rows.curlBox && !rows.shown.includes('pageTurn'), `the Bible note has no Curl row (${rows.shown})`);
    assert.deepEqual(rows.flips, [true, false], 'the Bible note: the Scroll switch turns on and off');
  } finally { if (browser) await browser.close(); await stopWeb(web); }
});
