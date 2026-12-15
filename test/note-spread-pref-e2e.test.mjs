// 横屏双页 stays ON after Save · Owner iPad landscape, Journal, v5.69.10 (2026-12-14): "When 2 pages in landscape mode is
// selected, it does show 2 pages, but then swiping to change the page goes back to one page and the setting is unchecked."
// Cause: the ⚙ Settings switch stored spread:true at once, then Save sent the Advanced JSON box painted when the dialog
// opened (still spread:false) as the app's whole prefs. The view kept two pages until the next swipe laid it out again.
// Since f0c4f79f (2026-12-09), which put the switch in the dialog beside that box. The same held for Curl / Slide (pageTurn).
// Driven by touch: ⚙, the switch, Save, then 30 mixed finger swipes across pages and days; a reload; the switch both ways.
// Throwaway root, generated notes, never live data. [webkit-ci]: also runs in the macOS WebKit job (iPad Safari's engine).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, showTopBar } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const IPAD = { viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 };   // iPad Air landscape
const pg = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>`, created: 1, updated: 1 });
const NOTES = [
  { id: 'd1', created: at(1, 1, 8), pages: [pg('a1', 'D1-1'), pg('a2', 'D1-2'), pg('a3', 'D1-3')] },
  { id: 'd2', created: at(1, 2, 8), pages: [pg('b1', 'D2-1'), pg('b2', 'D2-2'), pg('b3', 'D2-3'), pg('b4', 'D2-4'), pg('b5', 'D2-5')] },
  { id: 'd3', created: at(1, 3, 8), pages: [pg('c1', 'D3-1'), pg('c2', 'D3-2'), pg('c3', 'D3-3'), pg('c4', 'D3-4')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ v: 2, id: n.id, created: n.created, updated: 1, template: 'plain', pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created + 1, preview: '', pc: n.pages.length })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const SHOW_MS = 15000;   // the first spread after an open, as note-spread-e2e
const spreadOn = (f) => f.evaluate(() => { const p = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
  if (!p || p.style.display === 'none') return false; const a = ink.getBoundingClientRect(), b = p.getBoundingClientRect();
  return b.width > 300 && Math.abs(a.width - b.width) < 2 && (b.left > a.right || b.right < a.left); });
const where = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent.trim().slice(0, 6) + ' ' + document.querySelector('.pan-lbl').dataset.page);
const pref = (f, k) => f.evaluate((k) => (window.PAAppPrefs.get() || {})[k], k);
const stored = (p, k) => p.evaluate((k) => ((ME.appPrefs || {}).notes || {})[k], k);   // the shell's copy of what the server holds

async function tapIn(p, f, sel) { const g = await f.locator(sel).first().boundingBox(), b = await p.locator('#fr').boundingBox();
  await p.touchscreen.tap(b.x + g.x + g.width / 2, b.y + g.y + g.height / 2); }
async function openSettings(p, f) {
  await showTopBar(f); await tapIn(p, f, '.pag-gear');
  await f.waitForFunction(() => document.querySelector('.pag-ov.on') && !document.querySelector('.pag-ov.on .pag-go').disabled, null, { timeout: 8000 });
}
const rowTicked = (f, id) => f.evaluate((id) => document.querySelector('.pag-ov.on .pag-dev-' + id).checked, id);
// The user's flow: ⚙, set the switch to `on` (one tap when it differs), then Save; waits for the dialog to close.
async function setAndSave(p, f, id, on) {
  await openSettings(p, f);
  if ((await rowTicked(f, id)) !== on) await tapIn(p, f, '.pag-ov.on .pag-dev-' + id);
  await f.evaluate(() => window.PAAppPrefs.whenIdle());
  await tapIn(p, f, '.pag-ov.on .pag-go');
  await f.waitForFunction(() => !document.querySelector('.pag-ov.on'), null, { timeout: 8000 });
  await f.evaluate(() => window.PAAppPrefs.whenIdle()); await p.waitForTimeout(400);   // the shell's prefs push lands
}
async function reopen(p) {
  const f = await openJournal(p, { touch: true });
  await f.evaluate(() => { if (window.PATips) PATips.dismiss(); });
  return f;
}
// A finger swipe, dir +1 = forward. quick: 8 moves in one task; slow: 16 moves 25 ms apart. A new pointerId each time, as iOS.
let nextId = 300;
const swipe = (f, dir, slow) => f.evaluate(async ({ dir, slow, id }) => {
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * (dir > 0 ? 0.85 : 0.15);
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: id, isPrimary: true, clientX: x, clientY: y });
  const n = slow ? 16 : 8, step = 320 / n;
  c.dispatchEvent(ev('pointerdown', x0));
  for (let i = 1; i <= n; i++) { if (slow) await new Promise((res) => setTimeout(res, 25)); c.dispatchEvent(ev('pointermove', x0 - dir * i * step)); }
  c.dispatchEvent(ev('pointerup', x0 - dir * n * step)); }, { dir, slow, id: (nextId += 1) });
async function settle(f, p, was) {
  await f.waitForFunction(() => !document.querySelector('.pnsp-leaf') && getComputedStyle(document.querySelector('.pan-flip')).display === 'none', null, { timeout: 10000 });
  for (let i = 0; i < 30; i++) { await p.waitForTimeout(100); if ((await where(f)) !== was) break; }
  await p.waitForTimeout(400);
}
const twoShown = (f) => f.waitForFunction(() => { const x = document.querySelector('.pnsp-pic'); return x && x.style.display !== 'none'; }, null, { timeout: SHOW_MS });

test('two pages ticked in ⚙ Settings, then Save: 30 mixed swipes and a reload keep two pages and the setting', { skip: skip || tooEarly, timeout: 300000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });   // Continuous book: swipes cross days
  try {
    let f = await reopen(p);
    // As the owner had it: stored OFF (the switch, then Cancel, so this step does not lean on Save).
    await openSettings(p, f);
    if (await rowTicked(f, 'spread')) await tapIn(p, f, '.pag-ov.on .pag-dev-spread');
    await f.evaluate(() => window.PAAppPrefs.whenIdle());
    await tapIn(p, f, '.pag-ov.on .pag-btn:not(.pag-go)'); await f.waitForFunction(() => !document.querySelector('.pag-ov.on'));
    assert.equal(await stored(p, 'spread'), false, 'control: the setting starts stored off');
    f = await reopen(p);
    await setAndSave(p, f, 'spread', true);
    assert.equal(await stored(p, 'spread'), true, 'Save keeps the two pages the switch stored (it used to send the stale box: false)');
    await twoShown(f);
    // 30 swipes: back to the oldest day and forward again, twice over, quick and slow mixed.
    const plan = [...Array(30)].map((_, i) => ({ dir: [-1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, 1, 1][i % 15], slow: i % 3 === 1 }));
    const seen = new Set(), log = [];
    for (const [i, s] of plan.entries()) {
      const was = await where(f); await swipe(f, s.dir, s.slow); await settle(f, p, was);
      const now = await where(f), on = await spreadOn(f); seen.add(now.slice(0, 2)); log.push(`${s.dir > 0 ? '>' : '<'}${s.slow ? 's' : 'q'} ${now} ${on ? 'TWO' : 'ONE'}`);
      assert.ok(on, `two pages after swipe ${i + 1} (${log.join(' | ')})`);
      assert.equal(await pref(f, 'spread'), true, `the page's setting is still on after swipe ${i + 1}`);
    }
    assert.ok(['D1', 'D2', 'D3'].every((d) => seen.has(d)), `control: the swipes crossed every day (${log.join(' | ')})`);   // and today's blank page
    assert.equal(await stored(p, 'spread'), true, 'the stored setting is still on after the swipes');
    f = await reopen(p); await twoShown(f);
    assert.ok(await spreadOn(f), 'two pages after a reload');
    await openSettings(p, f);
    assert.equal(await rowTicked(f, 'spread'), true, 'the Settings switch shows the stored setting: on');
  } finally { await ctx.close(); }
});

test('the ⚙ Settings switch with Save turns two pages off and on again, and each survives a swipe and a reload', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    let f = await reopen(p);
    await setAndSave(p, f, 'spread', true); f = await reopen(p); await twoShown(f);
    await setAndSave(p, f, 'spread', false);
    assert.equal(await stored(p, 'spread'), false, 'off is stored (Save used to put the box\'s stale true back)');
    let was = await where(f); await swipe(f, 1, false); await settle(f, p, was);
    assert.equal(await spreadOn(f), false, 'one page after a swipe, as chosen');
    f = await reopen(p); await p.waitForTimeout(800);
    assert.equal(await spreadOn(f), false, 'one page after a reload');
    await setAndSave(p, f, 'spread', true);
    assert.equal(await stored(p, 'spread'), true, 'on is stored again');
    await twoShown(f);
    was = await where(f); await swipe(f, -1, true); await settle(f, p, was);
    assert.ok(await spreadOn(f), 'two pages after a swipe');
    f = await reopen(p); await twoShown(f);
    await openSettings(p, f);
    assert.equal(await rowTicked(f, 'spread'), true, 'the switch shows on after a reload');
  } finally { await ctx.close(); }
});

// Curl / Slide is stored in the same app prefs and was undone by Save the same way.
test('the Curl page-turn switch with Save stores what it shows, both ways', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  try {
    let f = await reopen(p);
    for (const on of [false, true, false]) {   // Curl is the default (nothing stored), so Slide first makes every step a tap
      await setAndSave(p, f, 'pageTurn', on);
      assert.equal(await stored(p, 'pageTurn'), on ? 'curl' : 'slide', `Save keeps ${on ? 'Curl' : 'Slide'}`);
      f = await reopen(p); await openSettings(p, f);
      assert.equal(await rowTicked(f, 'pageTurn'), on, `the switch shows ${on ? 'Curl' : 'Slide'} after a reload`);
      await tapIn(p, f, '.pag-ov.on .pag-btn:not(.pag-go)'); await f.waitForFunction(() => !document.querySelector('.pag-ov.on'));
    }
  } finally { await ctx.close(); }
});
