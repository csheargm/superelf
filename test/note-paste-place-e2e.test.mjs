// Paste lands where the user is looking, stays selected, and undoes in one step · 粘贴位置与撤销
// Owner 2026-12-10 (Journal, Draw): Select → Cut → Paste put the writing near the page TOP, over other ink, and
// it felt irreversible; and Paste was hard to find. Now (like Notability/GoodNotes): a Paste button beside Select
// in the floating toolbar while something is copied. It pastes at the last tap on the page, else back in the
// cut's place (no tap since), else at the CENTRE of the visible page; the paste stays selected; Undo removes it,
// Undo again restores the cut. The clipboard stays: other pages, other notes, a reload. A long-press on empty
// paper offers Paste at that point. Real shell + Journal on a throwaway root, iPad portrait size. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, notesDir } from './helpers-note-link.mjs';
import { noteSynced } from './helpers-timing.mjs';

const IPAD = { width: 834, height: 1194 };
const SHOTS = process.env.PA_SHOTS || '';   // the tip screenshot is evidence for the owner, written only on request (a CI runner has no owner folder)
const line = (y) => ({ t: 'pen', c: '#000000', w: 0.006, p: [[0.3, y, 0.5], [0.5, y + 0.01, 0.5], [0.7, y, 0.5]] });
const TOP = line(0.06), MID = line(0.62);   // writing at the page top, and the line that is cut from mid page
const IDS = ['ppill', 'pcentre', 'plong', 'pmulti', 'pother', 'pfull'];
// A page covered in writing, top to bottom: no free spot anywhere.
const FULL = Array.from({ length: 70 }, (_, i) => ({ t: 'pen', c: '#000000', w: 0.006, p: [[0.0, i * 0.02, 0.5], [1.0, i * 0.02, 0.5]] }));
before(async () => {
  await setup({ slugs: ['notes'], from: path.join('workspace', 'apps', 'notes') });   // the owner's Journal: the floating toolbar
  if (skip) return;   // no browser: no server root to seed (the guard once sat inside the comment above, so the hook threw)
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  for (const id of IDS) fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: id === 'pfull' ? [MID, ...FULL] : [TOP, MID], pageHtml: '', images: [] },
      { id: 'q' + id, created: t, updated: t, strokes: [TOP], pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
});
after(teardown);

async function open(id, ctx0) {
  const ctx = ctx0 || await newContext({ viewport: IPAD }); const page = ctx0 ? ctx.pages()[0] : await ctx.newPage(); const frame = await openJournal(page);
  await frame.evaluate(() => PATips.dismiss()); await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== 'note-paste') }));
  await frame.evaluate((i) => openEntry(i), id);
  await putListAway(page, frame, false);
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=select]'); if (b) b.click(); });
  return { ctx, page, frame };
}
const boxes = (f) => f.evaluate(() => pad.inkBoxes());
// Page-normalised point → window px (the app frame sits at #fr's offset).
async function toPx(page, frame, x, y) {
  const fr = await page.locator('#fr').boundingBox();
  const r = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; });
  return { x: fr.x + r.l + x * r.w, y: fr.y + r.t + y * r.w };
}
async function cutMid(page, frame) {
  const a = await toPx(page, frame, 0.25, 0.58), b = await toPx(page, frame, 0.75, 0.68);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
  assert.ok((await boxes(frame)).sel, 'the mid-page line is selected');
  await key(frame, 'x');
  await frame.waitForFunction(() => pad.inkBoxes().strokes.length === 1, null, { timeout: 5000 });
}
// ⌘-shortcuts as the iPad keyboard sends them: a keydown on the pad's document (Playwright WebKit's synthetic ⌘ chords
// do not reach the sandboxed app frame's document).
const key = (f, k, shift = false) => f.evaluate(([k, s]) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, shiftKey: s, bubbles: true, cancelable: true })), [k, shift]);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a.toFixed(3)} vs ${b.toFixed(3)}`);
// The pasted box (index i) touches no other box on the page.
const clearOfAll = (all, i) => all.forEach((o, j) => { if (j !== i) assert.ok(!overlaps(all[i], o), `the paste overlaps existing ink #${j}`); });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const pasteBtn = (f) => f.locator('.panf .pan-pastebtn');
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
async function selectMid(page, frame) {
  const a = await toPx(page, frame, 0.25, 0.58), b = await toPx(page, frame, 0.75, 0.68);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
  assert.ok((await boxes(frame)).sel, 'the mid-page line is selected');
}

test('Cut shows Paste beside Select in the toolbar; with no tap since, it puts the writing back, selected', { skip }, async () => {
  const first = await open('ppill'); await first.frame.evaluate(() => PAAppPrefs.whenIdle());
  const { ctx, page, frame } = await open('ppill', first.ctx);   // a fresh open: one tip per open, and the boot may have spent it
  assert.ok(!(await pasteBtn(frame).isVisible()), 'no Paste while nothing is copied');
  const before0 = (await boxes(frame)).strokes[1];
  await cutMid(page, frame);
  const btn = pasteBtn(frame);
  await btn.waitFor({ state: 'visible', timeout: 3000 });
  // Both boxes in ONE frame, after the bar's ResizeObserver has re-centred it: Paste widens the bar 44 px and place()
  // shifts it 22 px left a frame later, so two separate boundingBox() reads could straddle that (CI: Paste 417 vs Select 351).
  const [pb, sb] = await frame.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(
    ['.panf .pan-pastebtn', '.panf .pan-tool[data-tool=select]'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }))))));
  assert.ok(pb.height >= 44 && pb.width >= 44, `a 44 px target (${pb.width}x${pb.height})`);
  assert.ok(Math.abs(pb.y - sb.y) < 4 && Math.abs(pb.x - (sb.x + sb.width)) < 12, `right next to Select (${JSON.stringify([pb, sb])})`);
  assert.ok(pb.x >= 0 && pb.x + pb.width <= IPAD.width && pb.y >= 0, 'inside the viewport');
  assert.match(await btn.getAttribute('aria-label'), /粘贴|Paste/, 'labelled (the shell shows one half of a bilingual label per locale: zh-CN here)');
  await frame.waitForFunction(() => PATips.current() === 'note-paste', null, { timeout: 4000 }).catch(() => { /* asserted next */ });
  assert.equal(await frame.evaluate(() => PATips.current()), 'note-paste', 'the one-time tip shows beside it');
  await page.waitForTimeout(400);   // the tip fades in: the screenshot is evidence for the owner, not an assert
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, 'paste-pill.png') }); }
  await frame.evaluate(() => PATips.dismiss());
  await btn.click();
  const b = await boxes(frame);
  assert.equal(b.strokes.length, 2, 'pasted');
  near(b.strokes[1].x, before0.x, 0.01, 'x back in place'); near(b.strokes[1].y, before0.y, 0.01, 'y back in place');
  assert.ok(b.sel, 'the paste stays selected'); assert.ok(await btn.isVisible(), 'Paste stays: the clipboard can be pasted again');
  await ctx.close();
});

test('Paste goes to the last tap; a Copy pasted after a scroll lands at the visible centre; Undo/Redo cover cut and paste', { skip }, async () => {
  const { ctx, page, frame } = await open('pcentre');
  const orig = (await boxes(frame)).strokes[1];
  // 1. Copy, scroll so the visible area changes, Cmd+V → centre of what is on screen, selected, clear of the top ink.
  await selectMid(page, frame); await key(frame, 'c');
  await frame.evaluate(() => { let e = document.querySelector('.pan-ink'); while (e && e !== document.body) { if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) { e.scrollTop += 300; break; } e = e.parentElement; } });
  const want = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(), k = r.width;
    const y0 = Math.max(r.top, 0), y1 = Math.min(r.bottom, innerHeight), x0 = Math.max(r.left, 0), x1 = Math.min(r.right, innerWidth);
    return { x: ((x0 + x1) / 2 - r.left) / k, y: ((y0 + y1) / 2 - r.top) / k }; });
  await key(frame, 'v');
  let b = await boxes(frame); assert.equal(b.strokes.length, 3, 'pasted');
  const p = b.strokes[2];
  // Aimed at the visible centre; if ink is there it moves DOWN to the nearest free spot, never on top.
  near(centre(p).x, want.x, 0.03, 'centred across the visible page');
  assert.ok(centre(p).y >= want.y - 0.02 && centre(p).y <= want.y + 0.25, `at or just below the visible centre (${centre(p).y.toFixed(3)} vs ${want.y.toFixed(3)})`);
  clearOfAll(b.strokes, 2);
  assert.ok(b.sel && Math.abs(b.sel.y - p.y) < 0.01, 'the pasted writing is selected (floating, draggable)');
  await key(frame, 'z'); assert.equal((await boxes(frame)).strokes.length, 2, 'undo: the paste is gone in one step');
  // 2. A tap on empty paper, then the toolbar Paste → centred on the tap.
  const t = await toPx(page, frame, 0.5, 0.9); await page.mouse.click(t.x, t.y);
  await pasteBtn(frame).click();
  b = await boxes(frame); near(centre(b.strokes[2]).x, 0.5, 0.02, 'at the tap (x)'); near(centre(b.strokes[2]).y, 0.9, 0.02, 'at the tap (y)'); clearOfAll(b.strokes, 2);
  await key(frame, 'z');
  // 3. Cut → Undo restores it in place; Redo cuts again.
  await selectMid(page, frame); await key(frame, 'x');
  assert.equal((await boxes(frame)).strokes.length, 1, 'cut');
  await key(frame, 'z');
  const u = await boxes(frame); assert.equal(u.strokes.length, 2, 'undo: the cut writing is back');
  near(u.strokes[1].y, orig.y, 0.001, 'at its original place');
  await key(frame, 'z', true); assert.equal((await boxes(frame)).strokes.length, 1, 'redo re-applies the cut');
  await ctx.close();
});

test('a long-press on empty paper offers Paste at that point', { skip }, async () => {
  const { ctx, page, frame } = await open('plong');
  await cutMid(page, frame);
  // The shell receives the clip asynchronously, after the pad shows its Paste button.
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('pa_inkclip'))?.sel,null,{timeout:5000});
  // Age the stored cut, then check the button retires without losing the cut.
  await page.evaluate(()=>{
    const clip=JSON.parse(localStorage.getItem('pa_inkclip'));
    clip.copiedAt=Date.now()-3600000+500;
    document.querySelector('iframe').contentWindow.postMessage({pa:'prefs',inkClip:JSON.stringify(clip)},'*');
  });
  await pasteBtn(frame).waitFor({state:'hidden',timeout:3000});
  const at = await toPx(page, frame, 0.5, 0.4);
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();   // past LONG_PRESS_MS (500)
  const pill = frame.locator('.pan-pastepill'); await pill.waitFor({ state: 'visible', timeout: 2000 });
  assert.ok((await pill.boundingBox()).height >= 44, 'a 44 px pill');
  await pill.click();
  const b = await boxes(frame); assert.equal(b.strokes.length, 2, 'pasted');
  near(centre(b.strokes[1]).x, 0.5, 0.02, 'centred on the press (x)'); near(centre(b.strokes[1]).y, 0.4, 0.02, 'centred on the press (y)');
  assert.ok(!(await pill.isVisible()), 'the point pill goes; the toolbar Paste stays');
  await ctx.close();
});

test('the clipboard stays: paste on page 1, page 2, another note, and after a reload', { skip }, async () => {
  const { ctx, page, frame } = await open('pmulti');
  await cutMid(page, frame);
  const btn = pasteBtn(frame);
  const n = async () => (await boxes(frame)).strokes.length;
  await btn.click(); assert.equal(await n(), 2, 'copy 1 on page 1');
  await frame.evaluate(() => document.querySelector('.pan-next').click());
  await frame.waitForFunction(() => pad.inkBoxes().strokes.length === 1, null, { timeout: 5000 });
  await btn.click(); assert.equal(await n(), 2, 'copy 2 on page 2');
  await frame.evaluate(() => openEntry('pother'));
  await frame.waitForFunction(() => pad.inkBoxes().strokes.length === 2, null, { timeout: 8000 });
  await btn.waitFor({ state: 'visible', timeout: 3000 });
  await key(frame, 'v'); assert.equal(await n(), 3, 'copy 3 in another note (Cmd+V)');
  await frame.evaluate(() => new Promise((r) => setTimeout(r, 1500)));   // the autosave of the paste above settles before the reload
  const again = await open('ppill', ctx);
  const n2 = (await boxes(again.frame)).strokes.length;
  await pasteBtn(again.frame).waitFor({ state: 'visible', timeout: 5000 });
  await pasteBtn(again.frame).click();
  assert.equal((await boxes(again.frame)).strokes.length, n2 + 1, 'pasted after a reload: the clipboard is kept on this device');
  await ctx.close();
});

test('a paste onto a page with no free spot goes to the top of a NEW page after it; one Undo removes both', { skip }, async () => {
  const { ctx, page, frame } = await open('pfull');
  const b0 = await boxes(frame);
  await selectMid(page, frame); await key(frame, 'c');
  await pasteBtn(frame).click();
  await frame.waitForFunction((n) => { const b = pad.inkBoxes(); return b.pages === n + 1 && b.cur === 1 && b.strokes.length > 0; }, b0.pages, { timeout: 8000 }).catch(() => { /* asserted next */ });
  const b = await boxes(frame);
  assert.equal(b.cur, b0.cur + 1, 'the new page comes right after, and is shown');
  assert.ok(b.strokes.length > 0 && b.strokes.length < b0.strokes.length, 'only the paste is on it'); assert.ok(Math.min(...b.strokes.map((x) => x.y)) < 0.1, 'at its top');
  assert.ok(b.sel, 'selected');
  await key(frame, 'z');
  const u = await boxes(frame);
  assert.equal(u.pages, b0.pages, 'undo: the new page is gone'); assert.equal(u.cur, b0.cur, 'back on the full page');
  assert.equal(u.strokes.length, b0.strokes.length, 'and the full page is untouched');
  // Redo brings the pasted page back (nightly review 2026-12-11: the undo kept no redo entry, so the paste was lost).
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-redo').disabled), false, 'Redo is offered after that undo');
  await key(frame, 'z', true);
  await frame.waitForFunction((n) => { const x = pad.inkBoxes(); return x.pages === n + 1 && x.cur === 1; }, b0.pages, { timeout: 8000 }).catch(() => { /* asserted next */ });
  const r = await boxes(frame);
  assert.equal(r.pages, b0.pages + 1, 'redo: the new page is back'); assert.equal(r.cur, b0.cur + 1, 'and shown');
  assert.equal(r.strokes.length, b.strokes.length, 'with the pasted writing on it');
  await frame.evaluate(() => pad.flush());
  const disk = await noteSynced(path.join(notesDir(), 'entry-pfull.json'), (n) => n.pages.length === b0.pages + 1 && (n.pages[1].strokes || []).length === b.strokes.length);
  assert.equal(disk.pages.length, b0.pages + 1, 'and saved'); assert.equal(disk.pages[1].strokes.length, b.strokes.length, 'with its writing');
  await key(frame, 'z');
  await frame.waitForFunction((n) => pad.inkBoxes().pages === n, b0.pages, { timeout: 8000 }).catch(() => { /* asserted next */ });
  assert.equal((await boxes(frame)).pages, b0.pages, 'undo again: the page goes again');
  await ctx.close();
});
