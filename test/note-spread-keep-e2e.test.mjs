// 横屏双页 stays on while turning · Owner iPad 13-inch 2026-12-10 (landscape, Continuous book on, flipping): the two-page
// spread showed, then after finger swipes into other notes and days it dropped to ONE page at full width and stayed.
// This turns the spread within a note, across notes of the same day and across days, both directions, with a finger
// swipe and with ‹ ›, and checks after every turn that two pages are still side by side. Throwaway root, never live data.
// [webkit-ci]: also runs in the macOS WebKit job (PA_E2E_ENGINE=webkit, iPad Safari's engine).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const IPAD13 = { viewport: { width: 1366, height: 1024 }, hasTouch: true, deviceScaleFactor: 2 };
const page = (id, txt, images = []) => ({ id, strokes: [], images, pageHtml: `<div>${txt}</div>`, created: 1, updated: 1 });
const PHOTO = { path: 'missing.jpg', x: 0.1, y: 0.1, w: 0.5, h: 0.7 };
// Oldest first: day 1 has two notes (a same-day crossing), day 2 a lone photo page (odd), day 3 three pages.
const NOTES = [
  { id: 'd1a', created: at(1, 1, 8), pages: [page('a1', 'D1A-1'), page('a2', 'D1A-2')] },
  { id: 'd1b', created: at(1, 1, 15), pages: [page('b1', 'D1B-1'), page('b2', 'D1B-2'), page('b3', 'D1B-3')] },
  { id: 'd2', created: at(1, 2, 8), pages: [page('c1', 'D2-PHOTO', [PHOTO])] },
  { id: 'd3', created: at(1, 3, 8), pages: [page('e1', 'D3-1'), page('e2', 'D3-2'), page('e3', 'D3-3')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ v: 2, id: n.id, created: n.created, updated: 1, template: 'plain', pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created + 1, preview: '', pc: n.pages.length })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const SHOW_MS = 15000;   // the first spread after an open, as note-spread-e2e (two suites at once took over 5 s)
const spreadOn = (f) => f.evaluate(() => { const p = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
  if (!p || p.style.display === 'none') return false; const a = ink.getBoundingClientRect(), b = p.getBoundingClientRect();
  return b.width > 300 && Math.abs(a.width - b.width) < 2 && (b.left > a.right || b.right < a.left); });
const where = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent.trim().slice(0, 12) + ' ' + document.querySelector('.pan-lbl').dataset.page);
// A finger swipe in one task (note-ui's swipe classifier is wall-clock): dir +1 = forward (leftwards). Each touch gets a
// new pointerId, as iOS gives. The swipe before it lost its lift, as on iOS WebKit when the element the finger went down
// on is replaced mid-swipe (a cross-note reload re-renders the page): its pointerup goes to the detached element and
// never reaches the window (SPREAD_STALE_TOUCH). That finger, never lifted, turned the next swipe into a pinch out.
let nextId = 100;
const swipe = (f, dir) => f.evaluate(({ dir, id }) => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2;
  const x0 = r.left + r.width * (dir > 0 ? 0.85 : 0.15);
  const ev = (t, x, pid) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: pid, isPrimary: true, clientX: x, clientY: y });
  const gone = document.createElement('div'); c.parentNode.appendChild(gone);
  gone.dispatchEvent(ev('pointerdown', x0, id)); gone.remove(); gone.dispatchEvent(ev('pointerup', x0, id));   // the lost lift
  c.dispatchEvent(ev('pointerdown', x0, id + 1)); for (let i = 1; i <= 8; i++) c.dispatchEvent(ev('pointermove', x0 - dir * i * 40, id + 1));
  c.dispatchEvent(ev('pointerup', x0 - dir * 8 * 40, id + 1)); }, { dir, id: (nextId += 2) });
const button = (f, dir) => f.evaluate((dir) => document.querySelector(dir > 0 ? '.pan-next' : '.pan-prev').click(), dir);
// Settled: no leaf, no slide, no cross-note load still running, and the page text changed or stayed for a moment.
async function settle(f, p, was) {
  await f.waitForFunction(() => !document.querySelector('.pnsp-leaf') && getComputedStyle(document.querySelector('.pan-flip')).display === 'none', null, { timeout: 10000 });
  for (let i = 0; i < 40; i++) { await p.waitForTimeout(150); if ((await where(f)) !== was) break; }
  await p.waitForTimeout(500);
}

for (const how of ['swipe', 'button']) {
  test(`the two-page spread stays on after every ${how} turn: within a note, across notes and days, both ways`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
    const ctx = await newContext(IPAD13); const p = await ctx.newPage();
    await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
    try {
      const f = await openJournal(p, { touch: true });
      await f.waitForFunction(() => { const x = document.querySelector('.pnsp-pic'); return x && x.style.display !== 'none'; }, null, { timeout: SHOW_MS });
      await f.evaluate(() => { if (window.PATips) PATips.dismiss(); });
      const turn = how === 'swipe' ? swipe : button;
      const seen = [], legs = {};
      // From the newest day back to the oldest note, then forward again to the newest.
      for (const dir of [-1, 1]) {
        const leg = legs[dir] = { from: await where(f), at: [] };
        for (let k = 0; k < 7; k++) {
          const was = await where(f); await turn(f, dir); await settle(f, p, was);
          const now = await where(f), on = await spreadOn(f); seen.push(`${dir > 0 ? '>' : '<'} ${now} ${on ? 'TWO' : 'ONE'}`); leg.at.push(now);
          assert.ok(on, `two pages after ${how} ${dir > 0 ? 'forward' : 'back'} to "${now}" (${seen.join(' | ')})`);
        }
      }
      // Control, per direction: EACH leg reached every note but the one it began on. The forward leg begins on the
      // oldest note, so a run whose forward turns were all ignored stays on D1A and fails here (it used to pass on the
      // back leg's visits alone: nightly review 2026-12-11).
      for (const dir of [-1, 1]) { const leg = legs[dir], went = leg.at.join(' '), name = dir > 0 ? 'forward' : 'back';
        // Continuous pages (docs/adr/0066): D2's one page sits on the RIGHT, beside D1B-3, so the forward turn that shows
        // D1B-3 shows D2 too, and the next › goes on to D3 (D2 is never shown twice); that spread counts as reaching D2.
        const shown = (id) => went.includes(id) || id === 'D2-PHOTO' && went.includes('D1B-3');
        for (const id of ['D1A', 'D1B', 'D2-PHOTO', 'D3']) assert.ok(leg.from.startsWith(id) || shown(id), `control: the ${name} turns reached ${id} (${seen.join(' | ')})`);
        assert.notEqual(leg.at[leg.at.length - 1], leg.from, `control: the ${name} turns left "${leg.from}"`); }
      assert.ok(legs[1].from.startsWith('D1A'), `control: the forward leg starts at the oldest note (${legs[1].from})`);
    } finally { await ctx.close(); }
  });
}

// A double-tap on the live page zooms it to full width (the pill shows), as a finger does.
// Tapped right of D2's photo (x 0.1-0.6): a double-tap on a photo selects it, never zooms. Since a swipe right after a
// turn also turns (v5.69.9), the swipes below can end on that day.
async function zoomIn(p, f) {
  const b = await p.locator('#fr').boundingBox(), r = await f.evaluate(() => { const q = document.querySelector('.pan-ink').getBoundingClientRect(); return { x: q.left + q.width * 0.85, y: q.top + 200 }; });
  // The double-tap is a wall-clock gesture: on a loaded CI runner the second tap can arrive too late to pair with
  // the first (CI webkit 1/3 on v5.68.1; 3 of 3 pass locally). A person taps twice again; so does the test, at most
  // 3 times, and the zoom itself is still required below.
  for (let i = 0; i < 3; i++) {
    await p.touchscreen.tap(b.x + r.x, b.y + r.y); await p.waitForTimeout(80); await p.touchscreen.tap(b.x + r.x, b.y + r.y);
    if (await f.waitForFunction(() => document.querySelector('.pnsp-pill.on'), null, { timeout: 3000 }).then(() => true, () => false)) break;
  }
  assert.ok(await f.evaluate(() => !!document.querySelector('.pnsp-pill.on')), 'the double-tap zoomed the page');
  assert.equal(await spreadOn(f), false, 'control: zoomed to one page');
}

// A double-tap zooms one page to full width for writing; turning to another spread or day brings the two pages back.
test('a zoom to one page ends when the page turns to another spread or another day', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(IPAD13); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  try {
    const f = await openJournal(p, { touch: true });
    await f.waitForFunction(() => { const x = document.querySelector('.pnsp-pic'); return x && x.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await f.evaluate(() => { if (window.PATips) PATips.dismiss(); });
    const zoom = () => zoomIn(p, f);
    for (const [how, turn] of [['button', button], ['swipe', swipe]]) {
      for (const dir of [-1, 1]) {
        await zoom(); const was = await where(f);
        await turn(f, dir); await turn(f, dir); await settle(f, p, was);   // two single-page turns: always off the zoomed spread
        assert.ok(await spreadOn(f), `two pages again after a ${how} ${dir > 0 ? 'forward' : 'back'} from the zoom (${was} -> ${await where(f)})`);
      }
    }
  } finally { await ctx.close(); }
});

// CI webkit 3/3 on v5.69.3's first push: a swipe out of the zoom whose turn settled before the incoming page was drawn
// (the draw waits two frames, and a loaded runner gave none in time) left ONE page. The page change reached the spread
// only from inside the settle's relayout, which then laid the spread out again as one page. Frames are held here so the
// settle always comes first; the swipe out of the zoomed spread must still bring two pages back.
test('a swipe out of a zoom brings two pages back even when the turn settles before the next frame', { skip: skip || tooEarly, timeout: 60000 }, async () => {
  const ctx = await newContext(IPAD13); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  try {
    const f = await openJournal(p, { touch: true });
    await f.waitForFunction(() => { const x = document.querySelector('.pnsp-pic'); return x && x.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await f.evaluate(() => { if (window.PATips) PATips.dismiss(); });
    for (let k = 0; k < 4 && !(await where(f)).startsWith('D3-3'); k++) { const was = await where(f); await button(f, 1); await settle(f, p, was); }
    assert.ok((await where(f)).startsWith('D3-3'), `control: on the lone last page of D3 (${await where(f)})`);
    await zoomIn(p, f); const was = await where(f);
    await f.evaluate(() => { window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; });   // no frame until the settle has run
    await swipe(f, -1); await p.waitForTimeout(800);
    await f.evaluate(() => { window.requestAnimationFrame = window.__raf; });
    await settle(f, p, was);
    assert.ok((await where(f)).startsWith('D3-2'), `control: the swipe turned one page back (${was} -> ${await where(f)})`);
    assert.ok(await spreadOn(f), `two pages again after the swipe out of the zoom (${was} -> ${await where(f)})`);
  } finally { await ctx.close(); }
});
