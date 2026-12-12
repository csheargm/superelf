// 手机输入视图 · The phone typing view: on a 390 px iPhone the page's text shows at ~7 px, so tapping it to type
// lifts the page's own text layer into a full-width editor at real size (17 px or more). Done returns it to the
// page, laid out as before, and the stored note is exactly what the iPad path stores for the same edit.
// Real web.mjs on a throwaway root, the shipped Journal, WebKit via PA_E2E_ENGINE=webkit. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, textMode, wordAt, notesDir } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { waitFor } from './helpers-web.mjs';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const IPAD = { viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const MIN_EDIT_PX = 17;   // PANotePhoneType.MIN_EDIT_PX, read from the page below as well (R3)
const HTML = '<div><b>Bold</b> and <span style="color: rgb(200, 30, 30);">red</span> and '
  + '<span style="background-color: rgb(255, 240, 120);">lit</span></div><ul><li>one</li><li>two</li></ul>';
// A page with handwriting fits the phone's width with no floor (PANotePhone.fitK), the case where 18 px shows at ~7 px.
// A text-only page keeps its readable floor and needs no editor.
const INK = { p: [[0.1, 0.004, 0.5], [0.4, 0.008, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' };
const IDS = ['typePhone', 'typePad', 'typeText'];   // typeText: no ink, so its page keeps the readable floor (~15 px at 390)
const ADDED = ' typed here';
const notePath = (id) => path.join(notesDir(), `entry-${id}.json`);
const stored = (id) => { try { return String(readNoteJson(notePath(id)).pages[0].pageHtml || ''); } catch { return ''; /* mid-write */ } };

function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now();
  IDS.forEach((id) => fs.writeFileSync(notePath(id), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: id === 'typeText' ? [] : [INK], pageHtml: HTML, images: [] }] })));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
before(async () => { await setup({ slugs: ['notes'] }); if (!skip) seed(); });
after(teardown);

// Opening a note can dock the note list beside the page (CI), over the mode buttons, and its first tap only puts the
// list away: put it away as a user does, by one tap on empty paper (touch on the phone, the mouse at 1024).
const openNote = async (page, frame, id) => { await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(500);
  const touch = (page.viewportSize() || {}).width < 600; await putListAway(page, frame, touch); };
const editor = (frame) => frame.evaluate(() => { const e = document.querySelector('.pnt-edit'), tl = document.querySelector('.pan-textlayer');
  const r = tl.getBoundingClientRect();
  return { open: !!e && !e.hidden, inEditor: !!e && e.contains(tl), font: parseFloat(getComputedStyle(tl).fontSize), w: r.width, iw: innerWidth,
    min: window.PANotePhoneType && PANotePhoneType.MIN_EDIT_PX, onPage: !!tl.closest('.pan-pageInner') }; });
// A first-use tip left on screen by an earlier test can sit over the word a test taps: dismiss it as a user does (✕).
const tapWord = async (page, frame, word) => { if (await frame.evaluate(() => !!document.querySelector('.pat-x'))) await frame.locator('.pat-x').click();
  const at = await wordAt(page, frame, word); await page.touchscreen.tap(at.x, at.y); };
const caretToEnd = (frame) => frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer');
  const w = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT); let last = null; for (let n; (n = w.nextNode());) if (n.nodeValue.includes('lit')) last = n;
  const r = document.createRange(); r.setStart(last, last.length); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });

test('[webkit-ci] iPhone 390x844: tap the text, edit at real size, Done puts it back; iPad 1024: no editor, same stored data', { skip, timeout: 180000 }, async () => {
  // ── iPhone ──
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  let frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[0]); await textMode(frame);
  const before = await editor(frame);
  assert.equal(before.open, false, 'the editor is shut until the text is tapped');
  await tapWord(page, frame, 'red');
  const ed = await waitFor(async () => { const s = await editor(frame); return s.open ? s : null; }, 'tapping the tiny text opens the editor');
  assert.equal(ed.min, MIN_EDIT_PX);
  assert.ok(ed.inEditor, 'the page\'s own text layer is in the editor (the same element, so the same save path)');
  assert.ok(ed.font >= MIN_EDIT_PX, `computed text size ${ed.font}px >= ${MIN_EDIT_PX}px`);
  assert.ok(ed.w >= ed.iw - 2 && ed.w <= ed.iw + 1, `the editor is full width (${ed.w} of ${ed.iw})`);
  await caretToEnd(frame); await page.keyboard.type(ADDED);
  await frame.locator('.pnt-done').click();
  const back = await waitFor(async () => { const s = await editor(frame); return !s.open && s.onPage ? s : null; }, 'Done returns the text layer to the page');
  assert.ok(back.font < MIN_EDIT_PX + 2, 'on the page the layer wears the page\'s own size again');
  const phoneHtml = await waitFor(() => { const h = stored(IDS[0]); return h.includes(ADDED.trim()) ? h : null; }, 'the typed text is saved', { timeoutMs: 15000 });
  for (const kept of ['<b>Bold</b>', 'color: rgb(200, 30, 30)', 'background-color: rgb(255, 240, 120)', '<ul>', '<li>two</li>']) assert.ok(phoneHtml.includes(kept), `formatting kept: ${kept}`);
  // ── iPad (control): the same edit typed straight on the page. The same context, widened: a second context is a
  // second device, and the note's edit lock (held by the first) would open it read only.
  await page.setViewportSize(IPAD.viewport);
  frame = await openJournal(page);
  await openNote(page, frame, IDS[1]); await textMode(frame);
  await tapWord(page, frame, 'red'); await page.waitForTimeout(400);
  assert.equal((await editor(frame)).open, false, 'at 1024 px the editor does not open');
  await caretToEnd(frame); await page.keyboard.type(ADDED);
  await frame.evaluate(() => document.querySelector('.pan-textlayer').blur());
  const padHtml = await waitFor(() => { const h = stored(IDS[1]); return h.includes(ADDED.trim()) ? h : null; }, 'the iPad edit is saved', { timeoutMs: 15000 });
  assert.equal(phoneHtml, padHtml, 'the phone editor stores exactly what the iPad path stores');
  await ctx.close();
});

test('[webkit-ci] iPhone: the editor has a one-time bilingual tip beside Done, 中文 first', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  const reg = await frame.evaluate(() => (window.PATips ? PATips.registered() : []).find((r) => r.id === 'note-phone-type'));
  assert.ok(reg, 'the tip is registered');
  assert.match(reg.text, /^[一-鿿]/, 'Chinese first'); assert.match(reg.text, / · [A-Z]/, 'then English');
  await ctx.close();
});

test('[webkit-ci] iPhone: the keyboard inset lifts the editor bottom above the keyboard', { skip, timeout: 120000 }, async () => {
  const KB = 336;   // an iPhone keyboard over the frame (guessed from the iPhone 18 Pro Simulator; the exact height is not the point)
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[0]); await textMode(frame);
  await tapWord(page, frame, 'red');
  await waitFor(async () => (await editor(frame)).open, 'the editor opens');
  await page.evaluate((n) => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: n }, '*'), KB);
  const r = await waitFor(() => frame.evaluate((kb) => { const b = document.querySelector('.pnt-edit').getBoundingClientRect();
    return b.bottom <= innerHeight - kb + 1 ? { bottom: b.bottom, ih: innerHeight } : null; }, KB), 'the editor ends above the keyboard');
  assert.ok(r.bottom > 0);
  await ctx.close();
});

test('[webkit-ci] iPhone: the ONE formatting bar works in the editor: a word made red and bold is stored', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[0]); await textMode(frame);
  await tapWord(page, frame, 'two');
  await waitFor(async () => (await editor(frame)).open, 'the editor opens');
  const bars = await frame.evaluate(() => ({ n: document.querySelectorAll('.pan-fmt').length, inEditor: !!document.querySelector('.pnt-edit .pan-fmt') }));
  assert.deepEqual(bars, { n: 1, inEditor: true }, 'the pad\'s own bar, docked in the editor, never a copy');
  await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'), w = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (n.nodeValue === 'two') { const r = document.createRange(); r.selectNodeContents(n); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } });
  await frame.locator('.pnt-edit .pan-fmtbtn[data-cmd=bold]').click();
  await frame.locator('.pnt-edit .pan-ftc').click();
  const red = await frame.evaluate(() => { const b = [...document.querySelectorAll('.pan-tcpop [data-tc]')].find((x) => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})/i.exec(x.dataset.tc); return m && parseInt(m[1], 16) > 180 && parseInt(m[2], 16) < 110; }); return b && b.dataset.tc; });
  assert.ok(red, 'a red swatch exists');
  await frame.locator(`.pan-tcpop [data-tc="${red}"]`).click();
  assert.equal((await editor(frame)).open, true, 'picking a colour keeps the editor open');
  await frame.locator('.pnt-done').click();
  await waitFor(async () => { const s = await editor(frame); return !s.open && s.onPage; }, 'back on the page');
  assert.equal(await frame.evaluate(() => !!document.querySelector('.pnt-edit .pan-fmt')), false, 'the bar went home with the text');
  const html = await waitFor(() => { const h = stored(IDS[0]); const li = (h.match(/<li>(?:(?!<\/li>).)*two(?:(?!<\/li>).)*<\/li>/) || [''])[0];
    return /<b[ >]|font-weight/.test(li) && /color/.test(li) ? li : null; }, 'the bold red word is stored', { timeoutMs: 15000 });
  assert.ok(html.includes('two'));
  await ctx.close();
});

test('[webkit-ci] iPhone: a text-only page (shown ~15 px, under the 16 px line) opens the editor too', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[2]); await textMode(frame);
  const shown = await frame.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.pan-textlayer')).fontSize) * Number(document.querySelector('.pan-pageInner').style.zoom || 1));
  assert.ok(shown >= 13 && shown < 16, `CONTROL (R14): the text-only page shows between 13 and 16 px (${shown})`);
  await tapWord(page, frame, 'red');
  const ed = await waitFor(async () => { const s = await editor(frame); return s.open ? s : null; }, 'the editor opens');
  assert.ok(ed.font >= MIN_EDIT_PX);
  await ctx.close();
});

test('[webkit-ci] iPhone: leaving Text while the editor is open (a lock, a tool switch) closes it and keeps the text', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[2]); await textMode(frame);
  await tapWord(page, frame, 'red');
  await waitFor(async () => (await editor(frame)).open, 'the editor opens');
  await caretToEnd(frame); await page.keyboard.type(' kept');
  // The mode button sits behind the editor; a lock or the shell leaves Text the same way, by code.
  await frame.evaluate(() => (document.querySelector('.panf-mode') || document.querySelector('.pan-mdraw')).click());
  await waitFor(async () => { const s = await editor(frame); return !s.open && s.onPage ? s : null; }, 'the editor closes with Text mode');
  await waitFor(() => stored(IDS[2]).includes('lit kept'), 'the text typed before leaving is saved', { timeoutMs: 15000 });
  await ctx.close();
});

test('[webkit-ci] iPhone: a bar collapsed on the page opens expanded in the editor, and collapses again on Done', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[2]); await textMode(frame);
  await frame.evaluate(() => document.querySelector('.pan-fmt').classList.add('collapsed'));
  await tapWord(page, frame, 'red');
  await waitFor(async () => (await editor(frame)).open, 'the editor opens');
  assert.equal(await frame.evaluate(() => document.querySelector('.pnt-edit .pan-fmt').classList.contains('collapsed')), false, 'expanded in the editor');
  assert.ok(await frame.evaluate(() => document.querySelector('.pnt-edit .pan-ftc').getBoundingClientRect().width > 0), 'the colour control shows');
  await frame.locator('.pnt-done').click();
  await waitFor(async () => !(await editor(frame)).open, 'closed');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-fmt').classList.contains('collapsed')), true, 'collapsed again on the page');
  await ctx.close();
});

test('[webkit-ci] iPhone: the keyboard while the editor is open does not scroll the page under it', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await openNote(page, frame, IDS[2]); await textMode(frame);
  const top0 = await frame.evaluate(() => document.querySelector('.pan-stage').scrollTop);
  await tapWord(page, frame, 'two');
  await waitFor(async () => (await editor(frame)).open, 'the editor opens');
  await page.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: 500 }, '*'));
  await caretToEnd(frame); await page.keyboard.type(' x');
  await page.waitForTimeout(400);
  await frame.locator('.pnt-done').click();
  await waitFor(async () => !(await editor(frame)).open, 'closed');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-stage').scrollTop), top0, 'the page is where it was');
  await ctx.close();
});
