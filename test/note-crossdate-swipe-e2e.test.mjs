// 跨日翻页动画 · A cross-date finger swipe in the Continuous book ANIMATES like an in-note flip (owner iPad
// 2026-12-07: v5.48.6 claimed it, the iPad showed none). The page follows the finger DURING the drag (it used to
// wait, edge-pending, until release) and, after release, the slide really runs: the computed transform of the
// page passes through in-between values (a transition observed frame by frame), in both directions, with the
// neighbour read ahead (instant) and without. Throwaway root (helpers-note-link), never the live node.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext as ctx0, openJournal as open0, notesDir } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)
// These tests pin the single-page Slide turn: portrait (no two-page spread) and the Slide style picked, as a user can.
const newContext = (o = {}) => ctx0({ viewport: { width: 850, height: 1100 }, ...o });
const openJournal = async (p) => { const f = await open0(p); await f.evaluate(() => { const b = document.querySelector('.pnb-curlcb'); if (b && b.checked) { b.checked = false; b.dispatchEvent(new Event('change')); } }); return f; };

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
// A thick black bar across the middle of Jan 1's LAST page: the pixel the peek test looks for.
const INK = { t: 'pen', c: '#000000', w: 0.03, p: [[0.2, 0.5, 0.5], [0.5, 0.5, 0.5], [0.8, 0.5, 0.5]] };
const NOTES = [
  { id: 'jan1note', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: [page('p1', 'JAN-ONE-A'), { ...page('p2', 'JAN-ONE-B'), strokes: [INK] }] },
  { id: 'jan2note', created: at(Y, 1, 2, 8), updated: at(Y, 1, 2, 9), pages: [page('p3', 'JAN-TWO')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const has = (f, w) => f.waitForFunction((x) => document.querySelector('.pan-textlayer').textContent.includes(x), w, { timeout: 10000 });
// A finger drag of `frac` of the page width (dir +1 = to the next page = leftwards), NOT released.
const dragTo = (f, dir, frac) => f.evaluate(({ dir, frac }) => {
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2;
  const x0 = r.left + r.width * (dir > 0 ? 0.8 : 0.2);
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 51, isPrimary: true, clientX: x, clientY: y });
  window.__drag = { c, ev, x: x0 - dir * r.width * frac };
  c.dispatchEvent(ev('pointerdown', x0));
  for (const k of [0.25, 0.5, 0.75, 1]) c.dispatchEvent(ev('pointermove', x0 - dir * r.width * frac * k));
  const fl = document.querySelector('.pan-flip');
  return { overlay: fl.style.display, flip: fl.style.transform };
}, { dir, frac });
// Release, then sample the page's COMPUTED transform every frame for `ms`: a running transition shows
// several distinct in-between matrices; a jump shows one or two.
const releaseAndWatch = (f, ms = 600) => f.evaluate((ms) => new Promise((res) => {
  const d = window.__drag, pi = document.querySelector('.pan-pageInner'), seen = new Set(), t0 = performance.now();
  d.c.dispatchEvent(d.ev('pointerup', d.x));
  const tick = () => { seen.add(getComputedStyle(pi).transform);
    if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res([...seen]); };
  requestAnimationFrame(tick);
}), ms);
// In-between frames that prove a slide, not a jump (a jump shows none). 2, not 3: a loaded CI Mac runner drew only 2 in
// 600 ms (measured, CI run 48442558205, 2026-12-09); a local run draws many more.
const SLIDE_FRAMES = 2;
const between = (ms) => ms.filter((m) => { const x = /^matrix\(([^)]+)\)$/.exec(m); if (!x) return false;
  const tx = Math.abs(parseFloat(x[1].split(',')[4])); return tx > 1; });

test('a cross-date swipe follows the finger and slides like an in-note flip, both ways', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');                                    // the book opens at its end
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });   // the neighbour (Jan 1) IS read ahead: this test is the instant turn
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // a mouse device opens on Select: an iPad opens on the pen

  // Back across the date: mid-drag the outgoing page is already moving with the finger.
  const mid = await dragTo(frame, -1, 0.5);
  assert.equal(mid.overlay, 'block', 'mid-drag: the outgoing page is on the turn overlay');
  assert.match(mid.flip, /translateX\((?!0%?\))/, `mid-drag: it has moved with the finger (${mid.flip})`);
  const back = await releaseAndWatch(frame);
  assert.ok(between(back).length >= SLIDE_FRAMES, `after release the page slides (in-between transforms: ${JSON.stringify(back)})`);
  await has(frame, 'JAN-ONE-B');
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-pageInner').classList.contains('pan-edgeblank')), false, 'the page is shown again');

  // Forward again, past Jan 1's last page: the same.
  await p.waitForTimeout(400);
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // each day opens on the device's boot tool (Select with a mouse)
  const mid2 = await dragTo(frame, 1, 0.5);
  assert.equal(mid2.overlay, 'block');
  const fwd = await releaseAndWatch(frame);
  assert.ok(between(fwd).length >= SLIDE_FRAMES, `forward: the page slides (${JSON.stringify(fwd)})`);
  await has(frame, 'JAN-TWO');

  // A short drag released early snaps back: still Jan 2, nothing hidden.
  await p.waitForTimeout(400);
  await dragTo(frame, -1, 0.1);
  await frame.evaluate(() => new Promise((r) => setTimeout(r, 400)));   // a slow drag, not a flick
  await releaseAndWatch(frame);
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none');
  assert.match(await frame.evaluate(() => document.querySelector('.pan-textlayer').textContent), /JAN-TWO/, 'a short drag stays on the day');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-pageInner').style.visibility), '');

  // A pen stroke still on the glass when the page button turns to the previous day belongs to the OUTGOING
  // day (GPT r1 P1 #1: it used to be added to the incoming note).
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 3, x = r.left + r.width / 2;
    const ev = (t, dx) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 9, isPrimary: true, clientX: x + dx, clientY: y, pressure: 0.6 });
    window.__pen = { c, ev }; c.dispatchEvent(ev('pointerdown', 0)); for (const dx of [20, 40, 60]) c.dispatchEvent(ev('pointermove', dx)); });
  await frame.evaluate(() => document.querySelector('.pan-prev').click());
  await frame.evaluate(() => { const d = window.__pen; d.c.dispatchEvent(d.ev('pointermove', 80)); d.c.dispatchEvent(d.ev('pointerup', 80)); });
  await has(frame, 'JAN-ONE-B');
  const ink = (id) => readNoteJson(path.join(notesDir(), `entry-${id}.json`)).pages.reduce((n, pg) => n + (pg.strokes || []).length, 0);
  for (let i = 0; i < 50 && ink('jan2note') < 1; i++) await new Promise((x) => setTimeout(x, 100));
  await new Promise((x) => setTimeout(x, 1500));                  // past the autosave debounce on the new day
  assert.equal(ink('jan2note'), 1, 'the stroke was saved on the day it was drawn on');
  assert.equal(ink('jan1note'), 1, 'nothing crossed into the incoming day (only its seeded stroke)');
  await ctx.close();
});

// The other half of the claim (nightly review 2026-12-08: the test above always waited for the read-ahead, so the
// turn to a day NOT yet read was never run). Jan 1's file is held back, the swipe starts at once, and the test
// first proves the day really is unread; the page must still follow the finger, slide, and land on Jan 1.
// The held-back read is released by the test (a gate), not by a 1.5 s timer: on a loaded CI runner the evaluate round
// trips between the renewed claim and the control outlasted the timer, so the day was already read (run 48442558205).
const HOLD_MS = 1500;   // the slide-watch budget after release (guessed; the 3 s slack below covers a slow runner)
test('a cross-date swipe to a day that was NOT read ahead still follows the finger, slides and lands', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  let held = false, open = () => {}; const gate = new Promise((x) => { open = x; });
  await ctx.route(/entry-jan1note/, async (r) => { if (held) await gate; await r.continue().catch(() => { /* the context closed first */ }); });
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  // The page load's own read-ahead settles first (it would otherwise fill the renewed claim early); then renew the
  // claim, so a held-back read is in flight NOW, and drag in the same breath.
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  held = true;
  // The route alone did not hold the read on the macOS CI runner: Jan 1 arrived mid-drag with the route gate shut (CI run
  // 48709630569: claimed+null before the drag, read after it), so the control failed on some attempts. The app's own
  // read-ahead call is held too, in the page, released by the same gate: the control no longer depends on interception.
  await frame.evaluate(() => { const real = paLoad; let release; const shut = new Promise((x) => { release = x; });
    window.__openJan1 = release; paLoad = (p) => (/entry-jan1note/.test(p) ? shut.then(() => real(p)) : real(p)); });
  await frame.evaluate(() => { VISITS.drop('jan1note'); AHEAD_REQ.clear(); readAhead(); });
  const mid = await dragTo(frame, -1, 0.5);
  assert.equal(await frame.evaluate(() => AHEAD_REQ.has('jan1note') && !VISITS.has('jan1note')), true, 'control: Jan 1 is claimed but NOT read yet');
  assert.equal(mid.overlay, 'block', 'mid-drag: the outgoing page is on the turn overlay');
  assert.match(mid.flip, /translateX\((?!0%?\))/, `mid-drag: it has moved with the finger (${mid.flip})`);
  const watching = releaseAndWatch(frame, HOLD_MS + 3000);
  setTimeout(() => { open(); frame.evaluate(() => window.__openJan1()).catch(() => { /* the page moved on: nothing left held */ }); }, 300);   // the held-back day arrives after the release, as a slow network delivers it (guessed)
  const back = await watching;   // the slide runs once the held-back day has arrived; 3 s of slack for a slow CI runner (guessed)
  assert.ok(between(back).length >= SLIDE_FRAMES, `after release the page slides without the read-ahead (${JSON.stringify(back)})`);
  await has(frame, 'JAN-ONE-B');
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-pageInner').classList.contains('pan-edgeblank')), false, 'the page is shown again');
  await ctx.close();
});

// 跨日不黑屏 · Owner iPad 2026-12-08: in DARK mode a cross-day drag slid in a black panel (the hidden page exposed
// the stage ground #0d1110). Mid-drag, the incoming layer at the finger's side must be light paper, never dark or
// see-through, and must say it is opening. Measured with the neighbour NOT read ahead (the worst case).
const lum = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return -1; const [r, g, b, a = 1] = m[1].split(',').map(Number);
  return a < 1 ? -1 : 0.2126 * r + 0.7152 * g + 0.0722 * b; };
test('[webkit-ci] a cross-day drag in dark mode shows a paper page, never a dark or empty one', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ colorScheme: 'dark' }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.evaluate(() => { VISITS.drop('jan1note'); AHEAD_REQ.set('jan1note', {}); });   // claimed, not ready: no read-ahead copy
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await dragTo(frame, -1, 0.4);
  const seen = await frame.evaluate(() => { const pi = document.querySelector('.pan-pageInner'), r = document.querySelector('.pan-stage').getBoundingClientRect();
    const top = document.elementsFromPoint(r.left + r.width * 0.15, r.top + r.height / 2)[0];
    return { blank: pi.classList.contains('pan-edgeblank'), bg: getComputedStyle(pi).backgroundColor, vis: getComputedStyle(pi).visibility,
      hit: top === pi || pi.contains(top), label: getComputedStyle(pi, '::after').content }; });
  assert.equal(seen.vis, 'visible', 'the incoming layer is shown, not hidden');
  assert.ok(seen.hit, 'the incoming layer is what the eye sees at the finger side');
  assert.ok(lum(seen.bg) > 180, `the incoming layer is light paper, got ${seen.bg}`);
  assert.match(seen.label, /Opening/, 'the blank page says it is opening');
  await ctx.close();
});

// 跨日真页预览 · Owner iPad 2026-12-08: the incoming page of a cross-day drag is the REAL neighbour page, as an
// in-note drag shows, not a blank. With Jan 1 read ahead, a backward drag from Jan 2 must show Jan 1's LAST page
// under the finger: its text in the DOM and its ink in the drawn pixels, before release.
test('[webkit-ci] a cross-day drag shows the read-ahead neighbour page (text and ink) under the finger', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await dragTo(frame, -1, 0.4);
  const seen = await frame.evaluate(() => { const pk = document.querySelector('.pan-pageInner .pan-peek'); if (!pk) return null;
    const cv = pk.querySelector('canvas'), x = cv.getContext('2d'), k = cv.width / cv.getBoundingClientRect().width;
    const w = cv.getBoundingClientRect().width, px = x.getImageData(Math.round(w * 0.5 * k), Math.round(w * 0.5 * k), 1, 1).data;
    return { text: pk.textContent, ink: [px[0], px[1], px[2], px[3]], shown: getComputedStyle(pk).visibility,
      label: getComputedStyle(document.querySelector('.pan-pageInner'), '::after').content }; });
  assert.ok(seen, 'the incoming layer holds a peek of the neighbour day');
  assert.equal(seen.shown, 'visible');
  assert.match(seen.text, /JAN-ONE-B/, 'the neighbour LAST page text (going back)');
  assert.ok(seen.ink[3] === 255 && seen.ink[0] < 80, `the neighbour ink is drawn, got ${seen.ink}`);
  assert.ok(seen.label === 'none' || seen.label === 'normal', 'no "Opening" over a real page');
  await frame.evaluate(() => { const d = window.__drag; d.c.dispatchEvent(d.ev('pointerup', d.x)); });
  await has(frame, 'JAN-ONE-B');
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none' && !document.querySelector('.pan-peek'));
  await ctx.close();
});

// Owner Simulator check 2026-12-08: the book turned on AFTER the day opened read nothing ahead, so the first
// cross-day drag had no neighbour to show. Turning the book on must read both neighbours at once.
test('turning the book on after a day is open reads its neighbour ahead at once', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '0'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => typeof VISITS === 'object');
  assert.equal(await frame.evaluate(() => VISITS.has('jan1note')), false, 'book off: the neighbour is not read ahead');
  await frame.evaluate(() => { const cb = [...document.querySelectorAll('input[type=checkbox]')].find((c) => /Continuous|连续/.test(c.closest('label')?.textContent || ''));
    cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); });
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  await ctx.close();
});

// GPT r2 (2026-12-08): a read-ahead copy whose page cannot be drawn (a stroke with a null point) threw inside the
// drag before the drag was recorded, so release never ended it and the Journal stayed stuck mid-flip.
test('[webkit-ci] a neighbour copy that cannot be drawn falls back to paper, and the drag still ends', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  await frame.evaluate(() => { VISITS.put('jan1note', { pages: [{ id: 'bad', strokes: [{ t: 'pen', c: '#000', w: 0.01, p: [null, null] }], images: [], pageHtml: '' }] }); });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await dragTo(frame, -1, 0.1);                                   // a short drag: it snaps back
  // The fallback is the open note's own paper (colour + lines, no ink: owner iPad 2026-12-10), never the broken copy.
  const mid = await frame.evaluate(() => ({ blank: document.querySelector('.pan-pageInner').classList.contains('pan-edgeblank'),
    peek: !!document.querySelector('.pan-peek:not(.pan-peekpaper)'), paper: !!document.querySelector('.pan-peekpaper canvas') }));
  assert.deepEqual(mid, { blank: true, peek: false, paper: true }, 'paper fallback, no broken peek');
  await frame.evaluate(() => { const d = window.__drag; d.c.dispatchEvent(d.ev('pointerup', d.x)); });
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none' && !document.querySelector('.pan-pageInner').classList.contains('pan-edgeblank'), null, { timeout: 5000 });
  await has(frame, 'JAN-TWO');                                    // back on the day it started from, and usable
  await ctx.close();
});

// GPT r2: a cross-day drag that falls short snaps back; the neighbour page must stay on the exposed strip until
// the slide is over, not switch to the current day mid-slide.
test('[webkit-ci] a short cross-day drag snaps back with the neighbour page still showing until it settles', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await dragTo(frame, -1, 0.1);
  const atRelease = await frame.evaluate(() => { const d = window.__drag; d.c.dispatchEvent(d.ev('pointerup', d.x)); return !!document.querySelector('.pan-peek'); });
  assert.equal(atRelease, true, 'the peek stays while the page slides back');
  await frame.waitForFunction(() => !document.querySelector('.pan-peek') && document.querySelector('.pan-flip').style.display === 'none', null, { timeout: 5000 });
  await has(frame, 'JAN-TWO');
  await ctx.close();
});

// GPT r2: the book's preference listens to the shell only; a message from anyone else changes nothing.
test('a prefs message from a sender that is not the shell cannot turn the book on', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '0'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => typeof VISITS === 'object');
  await frame.evaluate(() => window.postMessage({ pa: 'prefs', yearBook: true }, '*'));   // the app frame posting to itself
  await p.waitForTimeout(500);
  assert.equal(await frame.evaluate(() => book.on()), false);
  await p.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'prefs', yearBook: true }, '*'));   // CONTROL: the shell can
  await frame.waitForFunction(() => book.on(), null, { timeout: 5000 });
  await ctx.close();
});

// GPT r3: the same undrawable copy on a COMMITTED turn reached reload() as its preview and threw before the
// real read. The turn must still land on the neighbour day, read from disk.
test('[webkit-ci] a committed cross-day turn with an undrawable copy still opens the real neighbour day', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await has(frame, 'JAN-TWO');
  await frame.waitForFunction(() => VISITS.has('jan1note'), null, { timeout: 10000 });
  await frame.evaluate(() => { VISITS.put('jan1note', { pages: [{ id: 'bad', strokes: [{ t: 'pen', c: '#000', w: 0.01, p: [null, null] }], images: [], pageHtml: '' }] }); });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await dragTo(frame, -1, 0.6);
  await frame.evaluate(() => { const d = window.__drag; d.c.dispatchEvent(d.ev('pointerup', d.x)); });
  await has(frame, 'JAN-ONE-B');                                  // the real day, from disk
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none' && !document.querySelector('.pan-pageInner').classList.contains('pan-edgeblank'), null, { timeout: 5000 });
  await ctx.close();
});
