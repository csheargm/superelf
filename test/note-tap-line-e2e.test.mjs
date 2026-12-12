// Tap-to-line in Text mode · 文字模式：点按空白处，光标到那一行
//
// Owner iPad 2026-12-08: in Notability a tap on an empty spot puts the caret on the line at that
// height; in the Journal the owner pressed Return many times to get from "Line 1" down to "Line 2".
// Real web.mjs on a throwaway root, the shipped Journal, a ruled note. [webkit-ci] runs this file in
// WebKit (iPad Safari's engine) too; locally: PA_E2E_ENGINE=webkit.
// Needs Playwright (PA_PLAYWRIGHT); skipped without it, like test/note-link-e2e.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { skip, setup, teardown, newContext, openJournal, putListAway, port, textMode, drawMode, wordAt, onDisk } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const serverRoot = () => { const pid = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -Fp | head -1`).toString().trim().slice(1);
  return execSync(`lsof -a -p ${pid} -d cwd -Fn | tail -1`).toString().trim().slice(1); };
const IDS = ['tapmouse', 'taptouch', 'tapleave', 'taptext', 'tapsoft'];   // tapsoft: the soft-break test saves its break; it must not leak into tapleave

function seed(root) {
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now();
  IDS.forEach((id) => fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'ruled',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: [], pageHtml: '<div>Line 1</div>', images: [] }] })));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
let ROOT = null;
const pageOf = (id) => { try { return readNoteJson(path.join(ROOT, 'workspace', 'data', 'notes', `entry-${id}.json`)).pages[0]; }
  catch { return null; /* mid-write: read again on the next poll */ } };
const layer = (frame) => frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'), s = getSelection();
  const at = s.rangeCount ? s.getRangeAt(0).startContainer : null;
  return { html: tl.innerHTML, kids: tl.children.length, focused: document.activeElement === tl,
    caretInLast: !!at && (at === tl.lastElementChild || tl.lastElementChild.contains(at)), lh: parseFloat(getComputedStyle(tl).lineHeight) * (tl.getBoundingClientRect().height / tl.offsetHeight) }; });   // one line in SCREEN px: the page is scaled to fit
const lineTop = (frame, word) => frame.evaluate((w) => { const it = document.createTreeWalker(document.querySelector('.pan-textlayer'), NodeFilter.SHOW_TEXT);
  for (let n; (n = it.nextNode());) if (n.nodeValue.includes(w)) { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().top; } return null; }, word);
// The default 1100x850 window is iPad landscape: the Journal lays the note out as a two-page spread, and that layout
// arrives a beat after the note opens (PANoteSpread re-fits after it attaches). A slow runner measured the line height
// at the single-page scale before it (CI run 48525719547: lh 35.4 px, Line 2 rendered 96 px = 4 lines at the spread's
// 24 px), so wait for the spread's facing page and a scale that holds across two frames before measuring anything.
// 60 s, guessed: the first open on a cold macOS CI runner took over 10 s once (run 48545870753) and over 30 s once
// (run 48697653509); a pass is not slowed.
const SETTLE_MS = 60000;
async function settled(frame) {
  await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SETTLE_MS });
  await frame.waitForFunction(() => new Promise((ok) => { const tl = document.querySelector('.pan-textlayer'), k = () => tl.getBoundingClientRect().height / tl.offsetHeight, a = k();
    requestAnimationFrame(() => requestAnimationFrame(() => ok(k() === a))); }), null, { timeout: SETTLE_MS });
}
// The docked note list can arrive AFTER openJournal put it away: on the macOS CI runner the first test of this file found
// it back beside the page (CI run 48710695894: stage 780x822 px, narrower than tall, so no two-page spread and the wait
// for the facing page ran out). Put it away again once the note is open, as a user taps it away, before measuring.
// That tap lands on paper; a note that opens in Text mode pads lines down to it (CI run 48720578926: ten lines before the
// test's own tap). Focus then leaves the page, which trims an untouched pad, so the test's tap starts from "Line 1" alone.
async function openNote(page, frame, id, touch = false) { await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(400);
  await putListAway(page, frame, touch); await frame.evaluate(() => document.activeElement && document.activeElement.blur());
  await textMode(frame); await settled(frame);
  assert.equal((await layer(frame)).html, '<div>Line 1</div>', `${id}: the note opens as seeded, no pad left from putting the list away`); }
// A point on empty paper `slots` lines under the middle of "Line 1".
async function below(page, frame, slots) { const p = await wordAt(page, frame, 'Line 1'); const { lh } = await layer(frame); return { x: p.x, y: p.y + lh * slots }; }

before(async () => { await setup({ slugs: ['notes'] }); if (!skip) { ROOT = serverRoot(); seed(ROOT); } });
after(teardown);

async function tapTypeSave(ctxOpts, id, tap) {
  const ctx = await newContext(ctxOpts); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: !!ctxOpts.hasTouch });
  await openNote(page, frame, id, !!ctxOpts.hasTouch);
  const at = await below(page, frame, 4);                // four line slots below Line 1 → caret on the 4th line under it
  await tap(page, at);
  const l = await layer(frame);
  assert.equal(l.kids, 5, `${id}: three blank lines padded, the caret line is the fourth (was ${l.html})`);
  assert.ok(l.focused && l.caretInLast, `${id}: the editor has focus and the caret is on the tapped line`);
  await page.keyboard.type('Line 2');
  const top1 = await lineTop(frame, 'Line 1'), top2 = await lineTop(frame, 'Line 2'), { lh } = await layer(frame);   // one line at the scale the tops were read at
  assert.ok(Math.abs(top2 - top1 - 4 * lh) < lh / 4,   // on the 4th line, not the 3rd or 5th (WebKit's scaled line box rounds a few px)
    `${id}: Line 2 sits 4 ruled lines under Line 1 (Δ=${top2 - top1}, lh=${lh}, lh at the tap=${l.lh})`);
  await onDisk(() => /Line 2/.test((pageOf(id) || {}).pageHtml || ''), `${id}: Line 2 saved`);
  assert.equal(pageOf(id).pageHtml, '<div>Line 1</div><div><br></div><div><br></div><div><br></div><div>Line 2</div>', `${id}: saved on that line`);
  await ctx.close();
}

test('mouse/Pencil-style click on empty paper: caret on that line, typing saved there', { skip }, async () => {
  await tapTypeSave({}, 'tapmouse', (page, at) => page.mouse.click(at.x, at.y));
});

test('finger tap (touch) on empty paper: same flow by touch', { skip }, async () => {
  await tapTypeSave({ hasTouch: true }, 'taptouch', (page, at) => page.touchscreen.tap(at.x, at.y));
});

test('tap then leave without typing: no stray empty lines in the page or on disk', { skip }, async () => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await openNote(page, frame, 'tapleave');
  let at = await below(page, frame, 5); await page.mouse.click(at.x, at.y);
  assert.equal((await layer(frame)).kids, 6, 'precondition: the tap padded lines');
  await frame.evaluate(() => document.activeElement.blur());           // focus leaves the page
  assert.equal((await layer(frame)).html, '<div>Line 1</div>', 'blur trims the untouched pad');
  at = await below(page, frame, 3); await page.mouse.click(at.x, at.y);
  assert.equal((await layer(frame)).kids, 4, 'precondition: padded again');
  await drawMode(frame);                                              // leaving Text mode trims too
  assert.equal((await layer(frame)).html, '<div>Line 1</div>', 'exit Text trims the pad');
  await page.waitForTimeout(800);                                    // any debounced save has run
  assert.equal(pageOf('tapleave').pageHtml, '<div>Line 1</div>', 'nothing extra saved');
  await ctx.close();
});

test('a soft break typed into a padded line is a real edit: kept on blur, not trimmed (GPT review v5.52)', { skip }, async () => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await openNote(page, frame, 'tapsoft');
  const at = await below(page, frame, 3); await page.mouse.click(at.x, at.y);
  const padded = (await layer(frame)).html;
  await page.keyboard.press('Shift+Enter');
  const typed = (await layer(frame)).html, brs = (h) => (h.match(/<br>/g) || []).length;
  assert.ok(brs(typed) > brs(padded), `CONTROL (R14): Shift+Enter added a break (${padded} -> ${typed})`);
  await frame.evaluate(() => document.activeElement.blur());
  const after = (await layer(frame)).html;
  // Chromium types it as <br><br> in a pad, WebKit as a new <div><br></div>: either way nothing typed is trimmed away.
  assert.ok(brs(after) >= brs(typed), `the pad holding the soft break survives the blur trim (${typed} -> ${after})`);
  await ctx.close();
});

test('a tap ON existing text keeps the normal caret: no lines added', { skip }, async () => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await openNote(page, frame, 'taptext');
  const p = await wordAt(page, frame, 'Line 1'); await page.mouse.click(p.x, p.y);
  const l = await layer(frame);
  assert.equal(l.html, '<div>Line 1</div>', 'no padding');
  assert.equal(await frame.evaluate(() => getSelection().anchorNode.nodeValue), 'Line 1', 'caret inside the word');
  await ctx.close();
});

test('first-use tip: shows once in Text mode, 中文 first, beside the mode button', { skip }, async () => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page); await openNote(page, frame, 'taptext');
  await frame.evaluate(() => PATips.reset());                     // the harness's own taps use tips up (dismissOnUse): start clean
  let cur = null;
  for (let i = 0; i < 20 && cur !== 'note-tap-line'; i++) {       // older tips first: step past them (hide = not seen, next one shows)
    await frame.waitForFunction(() => PATips.current(), null, { timeout: 3000 }).catch(() => { /* re-checked below */ });
    cur = await frame.evaluate(() => PATips.current());
    if (cur && cur !== 'note-tap-line') await frame.evaluate(() => PATips.hide());
  }
  assert.equal(cur, 'note-tap-line', 'the tap-to-line tip is shown');
  const box = await frame.evaluate(() => { const t = [...document.querySelectorAll('body *')].find((e) => e.children.length < 3 && /点按页面空白处/.test(e.textContent || ''));
    const r = t && t.getBoundingClientRect(); return t && { text: t.textContent, l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }; });
  assert.ok(box, 'the tip is on the page');
  assert.match(box.text, /文字模式下点按页面空白处.* · In Text, tap an empty spot/, '中文 first, then English');
  assert.ok(box.l >= 0 && box.t >= 0 && box.r <= box.w && box.b <= box.h, `inside the viewport ${JSON.stringify(box)}`);
  await frame.evaluate(() => PATips.dismiss()); await page.waitForTimeout(300);
  await frame.waitForFunction(() => (PATips.seen() || []).includes('note-tap-line'), null, { timeout: 10000 });   // seen after one dismissal (null = a prefs re-read in flight)
  await ctx.close();
});

test('a pad that gets an input but no text is never saved (Bold on the new line, then the app closes)', { skip }, async () => {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await openNote(page, frame, 'tapleave');
  const at = await below(page, frame, 3); await page.mouse.click(at.x, at.y);
  await frame.evaluate(() => document.querySelector('.pan-textlayer').dispatchEvent(new Event('input', { bubbles: true })));   // an input with no text (e.g. a style toggle)
  await page.waitForTimeout(900);                                    // the debounced commit has run
  assert.equal(pageOf('tapleave').pageHtml, '<div>Line 1</div>', 'the untouched pads were not written');
  await ctx.close();
});
