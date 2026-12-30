// 加一页 · Add page in Scroll view (owner 2026-12-14: "Allow creating new page when scrolling up and down mode enabled"),
// in a REAL browser at phone width: the owner's Journal on a throwaway root (helpers-note-link: never the live node), two
// seeded days. The SAME control as in flipping (⋯ → 加一页, which presses .pan-add) adds a page while the column still
// moves (the tail of a scroll: goTo read a deferred, stale layout and opened the next day instead, so the new page never
// came into view). The new page is in view, takes a pen stroke, and both persist across a reload; flipping still adds.
// PA_E2E_ENGINE=webkit runs it in Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, drawMode, notesDir, pageCmd } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
const NOTES = [
  { id: 'add1', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: [page('a1', 'ADD-ONE-A')] },
  { id: 'add2', created: at(Y, 1, 2, 8), updated: at(Y, 1, 2, 9), pages: [page('b1', 'ADD-TWO-A'), page('b2', 'ADD-TWO-B')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
const onDiskNote = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write: the next poll reads it */ } };
const PHONE = { viewport: { width: 390, height: 844 } };   // phone-first (R18): the narrowest width the app serves

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

async function open(scroll, device = PHONE) {
  const ctx = await newContext(device), p = await ctx.newPage();
  await p.addInitScript((v) => { try { localStorage.setItem('pa_notescroll', v); } catch { /* app frame: no storage */ } }, scroll ? '1' : '0');
  const frame = await openJournal(p);
  if (scroll) await frame.waitForFunction(() => document.querySelector('.pans-col') && document.querySelector('.pan').classList.contains('pans-on'));
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 10000 });
  return { ctx, p, frame };
}
// The counter names the page in the middle of the view (.pan-lbl text) and the live page (data-page).
const lbl = (f) => f.evaluate(() => { const l = document.querySelector('.pan-lbl'); return { view: l.textContent, live: l.dataset.page }; });
const liveInView = (f) => f.evaluate(() => { const r = document.querySelector('.pan-pageInner').getBoundingClientRect(), s = document.querySelector('.pan-stage').getBoundingClientRect();
  return r.top < s.top + s.height / 2 && r.bottom > s.top + s.height / 2; });   // the live page lies under the middle of the view
const penStroke = (f, pid) => f.evaluate((id) => { const c = document.querySelector('.pan-ink'), st = document.querySelector('.pan-stage').getBoundingClientRect(), r = c.getBoundingClientRect();
  const y = st.top + st.height / 2;   // the middle of the VIEW: on the live page, wherever the column is scrolled
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: id, isPrimary: true, clientX: x, clientY: y, pressure: 0.6 });
  c.dispatchEvent(ev('pointerdown', r.left + 60)); for (const dx of [90, 130, 170]) c.dispatchEvent(ev('pointermove', r.left + dx)); c.dispatchEvent(ev('pointerup', r.left + 170)); }, pid);

test('scroll view: Add page while the column still moves shows the new page; ink on it persists; flipping still adds', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  let { ctx, frame } = await open(true);
  assert.equal((await lbl(frame)).live, '2 / 2', 'opens on day two, its last page');
  // The same control as flipping: ⋯ lists 加一页 in scroll view too, and it is enabled.
  await frame.locator('.panf-more').click();
  assert.ok(await frame.evaluate(() => { const r = document.querySelector('.panf-menu [data-panf=add]'); if (!r) return false; const b = r.getBoundingClientRect();
    return !r.disabled && b.height >= 44 && b.left >= 0 && b.right <= innerWidth; }), '⋯ → 加一页 is there, enabled, a 44 px row on screen');
  await frame.locator('.panf-more').click();   // closed again: the press below is the menu row's own action (it presses .pan-add)
  // The tail of a scroll (a nudge within the 120 ms idle wait) and the press in the same tick: the column has not settled.
  await frame.evaluate(() => { const s = document.querySelector('.pan-stage'); s.scrollTop -= 30; document.querySelector('.pan-add').click(); });
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '3 / 3', null, { timeout: 10000 }).catch(async (e) => { throw new Error(`the new page became live (now ${JSON.stringify(await lbl(frame))}, on disk ${(onDiskNote("add2") || { pages: [] }).pages.length} pages): ${e.message}`); });
  await frame.waitForTimeout(800);   // past the idle wait: any settle that would move the view has run
  assert.deepEqual(await lbl(frame), { view: '3 / 3', live: '3 / 3' }, 'the new page is the one in view, and the live one');
  assert.ok(await liveInView(frame), 'the new page is scrolled into view');
  assert.match(await frame.evaluate(() => document.querySelector('.pans-sep span') && [...document.querySelectorAll('.pans-sep span')].map((s) => s.textContent).join('|')), /3 \/ 3/, 'its line reads "3 / 3"');
  await waitFor(() => { const n = onDiskNote('add2'); return n && n.pages.length === 3; }, 'the new page saved to day two', { timeoutMs: 10000 });
  assert.equal(onDiskNote('add1').pages.length, 1, 'day one untouched');

  // Ink at once on the new page.
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  await penStroke(frame, 71);
  await waitFor(() => { const n = onDiskNote('add2'); return n && n.pages.length === 3 && n.pages[2].strokes.length === 1; }, 'the stroke saved to the new page 3', { timeoutMs: 10000 });
  assert.ok(onDiskNote('add2').pages.slice(0, 2).every((pg) => !pg.strokes.length), 'pages 1 and 2 untouched');
  await ctx.close();

  // Reload in scroll view: day two has three pages, the stroke is on page 3.
  ({ ctx, frame } = await open(true));
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '3 / 3', null, { timeout: 10000 });
  assert.equal(await frame.evaluate(() => pad.inkBoxes().strokes.length), 1, 'the stroke is on the new page after a reload');
  await ctx.close();

  // Flipping (paged) mode: the same ⋯ → 加一页 still adds a page and shows it.
  ({ ctx, frame } = await open(false));
  assert.equal(await frame.evaluate(() => !!document.querySelector('.pans-col')), false, 'no column in flip view');
  await pageCmd(frame, 'add');
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '4 / 4', null, { timeout: 10000 });
  await waitFor(() => { const n = onDiskNote('add2'); return n && n.pages.length === 4; }, 'flipping: the fourth page saved', { timeoutMs: 10000 });
  assert.equal(onDiskNote('add2').pages[2].strokes.length, 1, 'page 3 keeps its stroke');
  await ctx.close();
});

// Whole-build test 2026-12-14 (B2): a plain ‹ › on a settled column scrolls only. Making the page live in the press's own
// frame drew a page there (pad.goPage), and the first frame after ‹ › came 58-140 ms late (baseline 28-76 ms). Pins: ‹ ›
// draws no page (no goPage) and keeps the live page; Add page on a settled column (not only mid-scroll) still makes the new
// page live and in view. Runs after the test above: day two has 3 or more pages.
test('scroll view: ‹ › on a settled column draws no page; Add page there still makes the new page live', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await open(true);
  try {
    await frame.waitForFunction(() => /^(\d+) \/ \1$/.test(document.querySelector('.pan-lbl').dataset.page || ''), null, { timeout: 10000 });   // day two, its last page
    const n = Number((await lbl(frame)).live.split(' / ')[1]), of = (k, m) => `${k} / ${m}`;
    assert.ok(n >= 3, `day two has the pages the test above added (${n})`);
    await frame.waitForTimeout(800);   // past the idle wait: the column is settled and laid out
    await frame.evaluate(() => { window.__goPages = 0; const g = pad.goPage; pad.goPage = (...a) => { window.__goPages++; return g.apply(pad, a); }; });
    await frame.evaluate(() => document.querySelector('.pan-prev').click());   // the toolbar's ‹ (hidden at phone width, so pressed in the page)
    await frame.waitForFunction((v) => document.querySelector('.pan-lbl').textContent.includes(v), of(n - 1, n), { timeout: 10000 });
    await frame.waitForTimeout(800);
    assert.deepEqual(await frame.evaluate(() => ({ goPages: window.__goPages, live: document.querySelector('.pan-lbl').dataset.page })), { goPages: 0, live: of(n, n) },
      '‹ › scrolled the column and drew no page in the press (the live page stays)');
    await frame.evaluate(() => document.querySelector('.pan-add').click());
    await frame.waitForFunction((v) => document.querySelector('.pan-lbl').dataset.page === v, of(n + 1, n + 1), { timeout: 10000 });
    await frame.waitForTimeout(800);
    assert.deepEqual(await lbl(frame), { view: of(n + 1, n + 1), live: of(n + 1, n + 1) }, 'Add page on a settled column: the new page is in view and live');
    assert.ok(await liveInView(frame), 'the new page is scrolled into view');
  } finally { await ctx.close(); }
});

// Whole-build test 2026-12-14 (momentum): Add page pressed 40 ms into a smooth scroll (a fling's stand-in) left the view
// one page ABOVE the new page in WebKit ("5 / 6", new page live but out of view), on the build and on the baseline: WebKit
// keeps a running smooth scroll going after goTo's scrollTop write. goTo now stops it first. Five presses, each must show
// the new page in view and live. Runs after the tests above: day two has 4 or more pages.
test('scroll view: Add page during a smooth scroll shows the new page in view, every time', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, frame } = await open(true);
  try {
    await frame.waitForFunction(() => /^(\d+) \/ \1$/.test(document.querySelector('.pan-lbl').dataset.page || ''), null, { timeout: 10000 });
    await frame.waitForTimeout(800);
    const log = [];
    for (let k = 0; k < 5; k++) {
      const n = Number((await lbl(frame)).live.split(' / ')[1]), want = `${n + 1} / ${n + 1}`;
      await frame.evaluate(() => { const s = document.querySelector('.pan-stage'); s.scrollTop = s.scrollHeight; }); await frame.waitForTimeout(500);
      await frame.evaluate(() => document.querySelector('.pan-stage').scrollBy({ top: -1500, behavior: 'smooth' })); await frame.waitForTimeout(40);
      await frame.evaluate(() => document.querySelector('.pan-add').click());
      await frame.waitForFunction((v) => document.querySelector('.pan-lbl').dataset.page === v, want, { timeout: 10000 });
      await frame.waitForTimeout(1200);   // the smooth scroll's own end and the idle wait have passed
      const got = await lbl(frame), inView = await liveInView(frame); log.push(`${got.view}|${got.live}|${inView}`);
      assert.ok(got.view === want && got.live === want && inView, `press ${k + 1}: the new page ${want} is in view and live (${log.join(' ; ')})`);
    }
  } finally { await ctx.close(); }
});

// GPT review 2026-12-14 (pen race): flipTo awaits the save and then calls goTo; a Pencil that went down in that window had
// its stroke cut by pad.goPage (endStroke), and the rest of the pen movement was dropped. A stroke really under the nib now
// holds the move until its lift. Pins: Add page, then ‹ and ›, each pressed mid-stroke: every point of the stroke is saved
// on the page where it began; after the lift Add page still shows the new page, live and in view. Runs after the tests above.
const PEN_ID = 73, STEP = 12;   // STEP: px per move, small enough that a dozen moves stay on a 390 px page
const penDown = (f) => f.evaluate(({ id }) => { const c = document.querySelector('.pan-ink'), st = document.querySelector('.pan-stage').getBoundingClientRect(), r = c.getBoundingClientRect();
  window.__pen = { x: r.left + 40, y: st.top + st.height / 2, left: r.left, width: r.width, moves: 0 };
  c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: id, isPrimary: true, clientX: window.__pen.x, clientY: window.__pen.y, pressure: 0.6, buttons: 1 })); }, { id: PEN_ID });
const penMoves = (f, k, up = false) => f.evaluate(({ id, k, step, up }) => { const c = document.querySelector('.pan-ink'), P = window.__pen;
  const ev = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: id, isPrimary: true, clientX: P.x, clientY: P.y, pressure: 0.6, buttons: t === 'pointerup' ? 0 : 1 });
  for (let j = 0; j < k; j++) { P.x += step; P.moves++; c.dispatchEvent(ev('pointermove')); }
  if (up) c.dispatchEvent(ev('pointerup'));
  return { lastX: (P.x - P.left) / P.width, moves: P.moves }; }, { id: PEN_ID, k, step: STEP, up });
const MOVE_WAIT_MS = 700;   // guessed: past the save flipTo awaits and the goTo after it (the cut showed within this before the fix)

test('scroll view: Add page and ‹ › pressed under a writing pen never cut the stroke', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, frame } = await open(true);
  try {
    await frame.waitForFunction(() => /^(\d+) \/ \1$/.test(document.querySelector('.pan-lbl').dataset.page || ''), null, { timeout: 10000 });
    await frame.waitForTimeout(800);
    await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    const strokesOn = (i) => { const n = onDiskNote('add2'); return n && n.pages[i] ? n.pages[i].strokes : null; };
    const wholeStroke = async (i, c0, end, what) => {
      await waitFor(() => { const s = strokesOn(i); return s && s.length === c0 + 1; }, `${what}: the stroke saved on page ${i + 1}`, { timeoutMs: 10000 });
      const p = strokesOn(i)[c0].p, maxX = Math.max(...p.map((q) => q[0]));
      assert.ok(p.length >= end.moves + 1, `${what}: every point is saved (${p.length} of ${end.moves + 1})`);
      assert.ok(Math.abs(maxX - end.lastX) < 0.01, `${what}: the stroke reaches the lift point (x ${maxX} vs ${end.lastX.toFixed(4)})`);
    };
    // Stroke 1: Add page mid-stroke.
    let n = Number((await lbl(frame)).live.split(' / ')[1]); const c1 = strokesOn(n - 1).length;
    await penDown(frame); await penMoves(frame, 3);
    await frame.evaluate(() => document.querySelector('.pan-add').click());
    await frame.waitForTimeout(MOVE_WAIT_MS); await penMoves(frame, 3);
    await frame.waitForTimeout(MOVE_WAIT_MS); const e1 = await penMoves(frame, 3, true);
    await wholeStroke(n - 1, c1, e1, 'Add page mid-stroke');
    const want = `${n + 1} / ${n + 1}`;
    await frame.waitForFunction((v) => document.querySelector('.pan-lbl').dataset.page === v, want, { timeout: 10000 });
    await frame.waitForTimeout(800);
    assert.deepEqual(await lbl(frame), { view: want, live: want }, 'after the lift the new page is in view and live');
    assert.ok(await liveInView(frame), 'the new page is scrolled into view');
    // Stroke 2: ‹ then › mid-stroke, on the new page.
    n += 1; const c2 = strokesOn(n - 1).length;
    await penDown(frame); await penMoves(frame, 3);
    await frame.evaluate(() => document.querySelector('.pan-prev').click());
    await frame.waitForTimeout(MOVE_WAIT_MS); await penMoves(frame, 3);
    await frame.evaluate(() => document.querySelector('.pan-next').click());
    await frame.waitForTimeout(MOVE_WAIT_MS); const e2 = await penMoves(frame, 3, true);
    await wholeStroke(n - 1, c2, e2, '‹ › mid-stroke');
    assert.equal(strokesOn(n - 2).length, c1 + 1, 'the page before holds only stroke 1');
  } finally { await ctx.close(); }
});

test('pull beyond the final sheet adds exactly one writable page, never from momentum or a stylus', {skip:skip||tooEarly,timeout:90000},async()=>{
  const {ctx,frame}=await open(true, { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  const count=()=>onDiskNote('add2').pages.length;
  const n=count();
  const pull=kind=>frame.evaluate(kind=>{
    const stage=document.querySelector('.pan-stage');
    const bottom=stage.scrollHeight-2*stage.clientHeight;
    stage.scrollTop=bottom;
    const touch=(type,y)=>{
      const point={clientX:150,clientY:y,identifier:1,touchType:kind==='pen'?'stylus':'direct'};
      const ev=new Event(type,{bubbles:true});
      const points=kind==='multi'?[point,{...point,identifier:2}]:[point];
      Object.assign(ev,{touches:type==='touchstart'?points:[],changedTouches:points});
      stage.dispatchEvent(ev);
    };
    if(kind!=='momentum') touch('touchstart',400);
    stage.scrollTop=bottom+180;
    if(kind!=='momentum') touch(kind==='cancel'?'touchcancel':'touchend',kind==='rest'?395:220);
  },kind);
  try {
    for(const kind of ['momentum','pen','multi','rest','cancel']) await pull(kind);
    await frame.waitForTimeout(400);
    assert.equal(count(),n);
    await pull('finger');
    await waitFor(()=>count()===n+1,'finger pull added a page',{timeoutMs:4500});
    await frame.waitForTimeout(400);
    assert.equal((await lbl(frame)).live,(n+1)+' / '+(n+1));
    assert.ok(await liveInView(frame));
    await drawMode(frame);
    await frame.evaluate(()=>document.querySelector('.pan-tool[data-tool="pen"]').click());
    await penStroke(frame,190);
    await waitFor(()=>onDiskNote('add2').pages[n]?.strokes.length===1,'the new page took ink',{timeoutMs:8000});
    assert.equal(count(),n+1);
  } finally {await ctx.close();}
  const reopened=await open(true);
  try {
    assert.equal((await lbl(reopened.frame)).live,(n+1)+' / '+(n+1));
    assert.equal(count(),n+1);
  } finally {await reopened.ctx.close();}
});

test('vertical scroll: wheel beyond the last page adds once per burst', { skip: skip || tooEarly, timeout: 60000 }, async () => {
  const { ctx, p, frame } = await open(true);
  try {
    const n = onDiskNote('add2').pages.length;
    const stage = frame.locator('.pan-stage');
    await stage.evaluate(s => { s.scrollTop = s.scrollHeight - 2*s.clientHeight + 3; });
    const r = await stage.boundingBox();
    await p.mouse.move(r.x+r.width/2, r.y+r.height/2);
    for(let i=0; i<3; i++) await p.mouse.wheel(0, 100);
    await waitFor(() => onDiskNote('add2')?.pages.length === n+1, 'wheel added a page');
    await frame.waitForTimeout(500);
    assert.equal(onDiskNote('add2').pages.length, n+1);
    assert.ok(await liveInView(frame));
  } finally { await ctx.close(); }
});

// Nightly review 2026-12-30: a quick trackpad scroll to the bottom keeps sending wheel events there (momentum), and
// those added a page. A burst that began above the end adds none; a new burst that starts at the end still adds.
test('vertical scroll: the momentum of a scroll to the bottom adds no page', { skip: skip || tooEarly, timeout: 60000 }, async () => {
  const { ctx, p, frame } = await open(true);
  try {
    const n = onDiskNote('add2').pages.length;
    const stage = frame.locator('.pan-stage');
    await stage.evaluate(s => { s.scrollTop = s.scrollHeight - 2*s.clientHeight - 150; });   // 150 px above the end of the paper
    const r = await stage.boundingBox();
    await p.mouse.move(r.x+r.width/2, r.y+r.height/2);
    for(let i=0; i<8; i++) await p.mouse.wheel(0, 100);   // one burst: it reaches the end and runs 650 px on
    await frame.waitForTimeout(1200);
    assert.equal(onDiskNote('add2').pages.length, n, 'no page from the momentum');
    await stage.evaluate(s => { s.scrollTop = s.scrollHeight - 2*s.clientHeight + 3; });
    for(let i=0; i<3; i++) await p.mouse.wheel(0, 100);
    await waitFor(() => onDiskNote('add2')?.pages.length === n+1, 'a pull that starts at the end still adds');
  } finally { await ctx.close(); }
});
