// 今天的空白页与第一笔 · Today's blank page and the first stroke (continuous pages, docs/adr/0066; review round 2, 2026-12-18).
// In the landscape spread the Journal is ONE notebook: past the year's last day comes today's blank page (never stored
// until written on). When the year's pages before today are odd, that last day starts on the LEFT and today's page sits on
// its right. It must open in place like any day's page: › and a pen stroke there open today with no slide and no page shown
// twice (it slid, and showed the last day's page in two spreads in a row). A stroke there is NOT kept (round 3, the one rule:
// kept only when held on the device by a page id that day stored; today's blank page has none), and the reader is told.
// Also: a next day saved before notebook ids (a text-only entry) does not keep it either, said; and a palm on the live page
// while a pen stroke that began on the next day's picture is down draws nothing, before or after that day opens (B3).
// Generated days (test/helpers-spread-days.mjs), results read from the notes ON DISK. Engines: Chromium (default) and
// WebKit (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node.
// INVARIANTS: today's page keeps the rect and side its picture had, nothing slides, the last day's page shows once; a stroke
// on today's picture or on the legacy day's is not kept, the "not kept" word shows, the day opens, and nothing changes on
// disk; a palm under the pen adds no stroke to either day. A last day dated TODAY has no blank page past it: the facing
// slot is its next sheet and a stroke there is kept as its new page (round 4, as main).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir, textMode, drawMode } from './helpers-note-link.mjs';
import { ENGINE, tooEarly, seed, disk, diskWait, open, near, WAIT_MS } from './helpers-spread-days.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const LAST = [1, 2, 3, 1];     // seven pages before today: d3 starts on the left, today's blank page on its right
const D3 = 6;                  // d3's page colour (COLS index: the seventh notebook page)
const counts = (all) => all.map((d) => d.map((p) => p.length));

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// d3 open (the year's last day, on the left), the pen picked: [d3#1 | today's blank page].
async function atYearEnd(ctx) {
  const A = await open(ctx);
  await A.openDay('d3'); await A.tool('pen');
  const s = await A.shows(D3, -1, 'd3 1 / 1', 'd3 open: today\'s blank page painted on its right');
  assert.equal(s[1].what, 'pic', 'control: the right side is a picture');
  return { A, L: s[0].r, R: s[1].r };
}

test(`${ENGINE} › from the year's last day opens today's blank page in place: no slide, the last day's page shown once`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(LAST); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, L, R } = await atYearEnd(ctx);
    for (const how of ['button', 'swipe']) {
      // curId changes before reload replaces the preview. newEntry sets blankAt after reload.
      const beforeOpen = await A.frame.evaluate(() => blankAt);
      await A.watch();
      if (how === 'button') await A.btn(1); else await A.swipe(1);
      await A.frame.waitForFunction((old) => curId === null && blankAt !== old, beforeOpen, { timeout: WAIT_MS }); await A.quiet();
      const s = await A.shows(D3, -1, 'null 1 / 1', `${how}: today open, the same spread`);
      assert.equal(await A.moved(), 0, `${how}: nothing slid`);
      assert.equal(s[1].what, 'ink', `${how}: today's page is live, on the RIGHT`);
      near(s[1].r, R, `${how}: today's live page has the rect its picture had`); near(s[0].r, L, `${how}: d3's page stays where it was`);
      assert.equal(await A.frame.evaluate(() => document.querySelector('.pan-next').disabled), true, `${how}: the end of the notebook`);
      if (how === 'button') {   // ‹ turns to the spread before (d3 opens in place, then the turn goes on): (d2#2 | d2#3), as the notebook reads
        await A.btn(-1); await A.shows(4, 5, 'd2 2–3 / 3', '‹ from today: the spread before');
        await A.openDay('d3'); await A.shows(D3, -1, 'd3 1 / 1', 'd3 again'); }
    }
    assert.deepEqual(counts([disk('d3')]), [[3]], 'd3 unchanged: no page was added to it');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

// Every word shown (the flash element is made at its first word).
const words = (A) => A.frame.evaluate(() => { const w = window.__said = [];
  new MutationObserver(() => { const f = document.querySelector('.pan-flash'); if (f && f.textContent && w[w.length - 1] !== f.textContent) w.push(f.textContent); })
    .observe(document.body, { childList: true, characterData: true, subtree: true }); });
const NOT_KEPT = /这一笔没有记下，请再写一次/;

test(`${ENGINE} a stroke on today's blank page beside the last day opens it in place; the stroke is not kept, and the reader is told`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(LAST); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await atYearEnd(ctx); await words(A);
    await A.watch();
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.waitForFunction(() => curId === null, null, { timeout: WAIT_MS }); await A.quiet();
    assert.equal(await A.moved(), 0, 'nothing slid while today opened');
    await A.frame.waitForFunction(() => /这一笔没有记下/.test(window.__said.join('|')), null, { timeout: WAIT_MS, polling: 100 });
    assert.match(await A.frame.evaluate(() => window.__said.join(' | ')), NOT_KEPT, 'the true bilingual word');
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(readNoteJson(path.join(notesDir(), 'journal.json')).entries.filter((x) => !/^d\d$/.test(x.id)), [], 'today is not stored: nothing was written on it');
    assert.equal(await A.frame.evaluate(() => pad.inkBoxes().strokes.length), 0, 'today\'s live page holds no stroke (none placed by position)');
    assert.deepEqual(counts([disk('d3')]), [[3]], 'd3 keeps its one page and its ink');
    const sides = await A.sides(); assert.deepEqual(sides.map((x) => x.what), ['pic', 'ink'], 'today live on the right');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

// REVIEW ROUND 4 (a regression vs main): when the year's last day IS today, the slot past it is that note's next sheet, not
// a second blank page for today, so the pen stroke there is kept as today's new page (main kept it; round 3 dropped it).
test(`${ENGINE} the last day dated today: a stroke on the facing slot is kept as its new page, no new entry, no "not kept" word`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(LAST);
  const today = new Date(); today.setHours(0, 0, 1, 0); const t = today.getTime();   // today, earlier than now
  const f = path.join(notesDir(), 'entry-d3.json'), idx = path.join(notesDir(), 'journal.json');
  fs.writeFileSync(f, JSON.stringify(Object.assign(readNoteJson(f), { created: t, updated: t })));
  const j = readNoteJson(idx); j.entries.find((e) => e.id === 'd3').created = t; fs.writeFileSync(idx, JSON.stringify(j));
  const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await atYearEnd(ctx); await words(A);
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.evaluate(() => pad.flush());
    const got = await diskWait(A.page, (d) => d[0].length === 2 && d[0][1].length === 1, 'the stroke reaches d3 as its page 2', ['d3']);
    assert.deepEqual(counts(got), [[3, 1]], 'd3 keeps its page and gains the stroke on a new page 2');
    assert.equal(await A.frame.evaluate(() => curId), 'd3', 'd3 stays open: no blank page for today opened');
    assert.deepEqual(readNoteJson(idx).entries.filter((x) => !/^d\d$/.test(x.id)), [], 'no new entry for today');
    assert.doesNotMatch(await A.frame.evaluate(() => window.__said.join(' | ')), NOT_KEPT, 'no "not kept" word');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} Text and Select on today's blank page beside the last day: the press only opens it in place, the tool kept; the next press edits there`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(LAST); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await atYearEnd(ctx);
    const caret = () => A.frame.evaluate(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); });
    const stored = () => readNoteJson(path.join(notesDir(), 'journal.json')).entries.filter((x) => !/^d\d$/.test(x.id)).map((x) => x.id);
    await textMode(A.frame); await A.watch();
    const p = A.toScreen(R, 0.3, 0.6); await A.page.mouse.click(p.x, p.y);
    await A.frame.waitForFunction(() => curId === null, null, { timeout: WAIT_MS }); await A.quiet();
    assert.equal(await A.moved(), 0, 'Text: nothing slid'); assert.equal(await caret(), false, 'Text: no caret from the press that opened today');
    await A.page.keyboard.type('Qzlost'); await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(stored(), [], 'a word typed at once lands nowhere: today is not stored');
    await A.page.mouse.click(p.x, p.y); await A.frame.waitForFunction(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); }, null, { timeout: WAIT_MS });
    await A.page.keyboard.type('Qztoday'); await A.frame.evaluate(() => { document.activeElement.blur(); return pad.flush(); });
    let id = null; for (const t0 = Date.now(); !id && Date.now() - t0 < WAIT_MS;) { await A.page.waitForTimeout(200); try { id = stored()[0] || null; } catch { /* a half-written index */ } }
    assert.ok(id, 'the second press placed the caret on today and the word stored it');
    assert.match(readNoteJson(path.join(notesDir(), `entry-${id}.json`)).pages[0].pageHtml, /Qztoday/); assert.doesNotMatch(JSON.stringify(readNoteJson(path.join(notesDir(), `entry-${id}.json`))), /Qzlost/);
    // Select: from d3 again. Today is a stored day now, so the slot shows its copy (once read): the press opens it in place too.
    await A.openDay('d3'); await A.frame.waitForFunction((id) => VISITS.has(id), id, { timeout: WAIT_MS }); await A.quiet(); await A.page.waitForTimeout(300);   // that day's copy painted
    await drawMode(A.frame); await A.tool('select'); await A.watch();
    const m0 = A.toScreen(R, 0.05, 0.1), m1 = A.toScreen(R, 0.9, 0.5);
    await A.page.mouse.move(m0.x, m0.y); await A.page.mouse.down(); for (let i = 1; i <= 8; i++) await A.page.mouse.move(m0.x + (m1.x - m0.x) * i / 8, m0.y + (m1.y - m0.y) * i / 8); await A.page.mouse.up();
    await A.frame.waitForFunction(() => curId !== 'd3', null, { timeout: WAIT_MS }); await A.quiet();
    assert.equal(await A.moved(), 0, 'Select: nothing slid');
    assert.equal(await A.frame.evaluate(() => ((document.querySelector('.pan-tool.on') || {}).dataset || {}).tool), 'select', 'Select kept');
    assert.equal(await A.frame.evaluate(() => !!pad.inkBoxes().sel), false, 'the press that opened it selected nothing');
    assert.deepEqual(counts([disk('d3')]), [[3]], 'd3 unchanged');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a next day saved before notebook ids (text only): the first stroke is not kept, said; the day opens unchanged`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed([1, 1]);
  const f = path.join(notesDir(), 'entry-d1.json'), old = readNoteJson(f);
  fs.writeFileSync(f, JSON.stringify({ v: 1, id: 'd1', created: old.created, updated: old.updated, text: '<p>An old day.</p>', draw: null }));
  const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    await A.frame.waitForFunction(() => VISITS.has('d1'), null, { timeout: WAIT_MS }); await A.quiet();
    const s = await A.sides(); assert.equal(s[1].what, 'pic', 'control: d1\'s page painted on the right');
    await words(A);
    // The open waits so the stroke is surely made on the picture, before d1 is live (a slow device or node).
    await A.frame.evaluate(() => { const r0 = pad.reload; pad.reload = async (...a) => { await new Promise((r) => setTimeout(r, 2500)); return r0(...a); }; });
    await A.stroke(A.toScreen(s[1].r, 0.2, 0.7), A.toScreen(s[1].r, 0.6, 0.72));
    assert.equal(await A.frame.evaluate(() => curId), 'd0', 'control: d1 was not live at the lift');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(1500);
    assert.match(await A.frame.evaluate(() => window.__said.join(' | ')), NOT_KEPT, 'the true bilingual word');
    assert.equal(await A.frame.evaluate(() => pad.inkBoxes().strokes.length), 0, 'no stroke on d1 (none placed by position)');
    assert.equal(await A.page.evaluate(() => PALocalSave.pending()), 0, 'nothing held on the device for it');
    const now = readNoteJson(f); assert.ok(!(now.pages || []).some((p) => (p.strokes || []).length), 'd1 on disk holds no stroke');
    assert.match(JSON.stringify(now), /An old day/, 'its text kept');
    assert.deepEqual(counts([disk('d0')]), [[3]], 'd0 unchanged');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

// Synthetic pointer events in the app frame: a pen (Pencil) and a resting palm (a touch) at a fraction of a rect.
const ptr = (A, sel, type, kind, id, r, fx, fy, primary = true) => A.frame.evaluate(([sel, type, kind, id, r, fx, fy, primary]) => {
  const el = document.querySelector(sel), x = r.x + r.w * fx, y = r.y + r.h * fy;
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: kind, pointerId: id, isPrimary: primary,
    clientX: x, clientY: y, pressure: type === 'pointerup' ? 0 : 0.5, buttons: type === 'pointerup' ? 0 : 1, width: kind === 'touch' ? 30 : 1, height: kind === 'touch' ? 30 : 1 }));
}, [sel, type, kind, id, r, fx, fy, primary]);
const palm = async (A, r, id) => { await ptr(A, '.pan-ink', 'pointerdown', 'touch', id, r, 0.4, 0.5);
  for (let i = 1; i <= 6; i++) await ptr(A, '.pan-ink', 'pointermove', 'touch', id, r, 0.4 + i * 0.04, 0.52);
  await ptr(A, '.pan-ink', 'pointerup', 'touch', id, r, 0.64, 0.52); };

test(`${ENGINE} a palm on the live page while a pen stroke from the next day's picture is down draws nothing, before or after that day opens`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  await ctx.addInitScript(() => { try { localStorage.setItem('pa_fingerdraw', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    const s = await A.shows(0, 1, 'd0 1 / 1', 'd0 open: d1\'s first page painted on its right'); const L = s[0].r, R = s[1].r;
    // Control: finger drawing is on, so a lone finger on d0's live page draws there.
    await palm(A, L, 31); await A.frame.evaluate(() => pad.flush());
    await diskWait(A.page, (d) => d[0][0].length === 4, 'control: a lone finger draws on d0');
    await A.frame.evaluate(() => { const r0 = pad.reload; pad.reload = async (...a) => { await new Promise((r) => setTimeout(r, 2500)); return r0(...a); }; });
    await ptr(A, '.pnsp-pic', 'pointerdown', 'pen', 21, R, 0.3, 0.6);
    for (let i = 1; i <= 4; i++) await ptr(A, '.pnsp-pic', 'pointermove', 'pen', 21, R, 0.3 + i * 0.05, 0.6);
    assert.equal(await A.frame.evaluate(() => curId), 'd0', 'control: d1 not open yet');
    await palm(A, L, 32);                                     // the palm on d0 while the pen is down
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS });
    await A.frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS });
    await palm(A, R, 33);                                     // the palm on d1, live now, the pen still down
    await ptr(A, '.pnsp-pic', 'pointerup', 'pen', 21, R, 0.5, 0.6);
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(1500);
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the pen stroke reaches d1#1');
    assert.deepEqual(counts(got), [[4], [4, 3], [3, 3, 3]], 'the pen stroke on d1#1 only; no palm stroke on d0 or d1');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});
