// Text colour in Text mode · 文字模式：改文字颜色
//
// Owner iPad 2026-12-11: no way to change the text colour; the bar's native colour input read as a
// plain swatch. Now an "A" button opens the same swatch popover as the highlighter. Real web.mjs on a
// throwaway root, the shipped Journal. [webkit-ci] runs this file in WebKit (iPad Safari's engine) too;
// locally: PA_E2E_ENGINE=webkit. Needs Playwright (PA_PLAYWRIGHT); skipped without it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, textMode, selectWord, wordAt, notesDir, onDisk } from './helpers-note-link.mjs';

const IDS = ['tcsel', 'tccaret', 'tcdef', 'tccustom'];
const RED_HEX = '#e5484d', RED = 'rgb(229, 72, 77)';   // COLORS' red, and the same as a computed colour
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  IDS.forEach((id) => fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'ruled',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: [], pageHtml: '<div>Hello world</div>', images: [] }] })));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
before(async () => { await setup({ slugs: ['notes'] }); if (!skip) seed(); });
after(teardown);

async function open(id) {
  const ctx = await newContext(); const page = await ctx.newPage();
  const frame = await openJournal(page);
  await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(400);
  await putListAway(page, frame); await textMode(frame);
  return { ctx, page, frame };
}
// The colour a word is drawn in (the computed colour of its text node's parent).
const colourOf = (frame, word) => frame.evaluate((w) => { const it = document.createTreeWalker(document.querySelector('.pan-textlayer'), NodeFilter.SHOW_TEXT);
  for (let n; (n = it.nextNode());) if (n.nodeValue.includes(w)) return getComputedStyle(n.parentNode).color; return null; }, word);
async function pick(frame, chip) {
  await frame.locator('.pan-fmt.on .pan-ftc').click();
  await frame.waitForSelector('.pan-tcpop.on');
  await frame.locator(`.pan-tcpop [data-tc="${chip}"]`).click();
  assert.ok(!(await frame.evaluate(() => document.querySelector('.pan-tcpop').classList.contains('on'))), 'a swatch closes the popover');
}

test('select a word, A then red: the word turns red and is saved red; the rest stays', { skip }, async () => {
  const { ctx, page, frame } = await open('tcsel');
  const plain = await colourOf(frame, 'Hello');
  assert.notEqual(plain, RED, 'precondition: the text is not red yet');
  await selectWord(page, frame, 'world');
  await pick(frame, RED_HEX);
  assert.equal(await colourOf(frame, 'world'), RED, 'the selected word is red');
  assert.equal(await colourOf(frame, 'Hello'), plain, 'CONTROL: the unselected word keeps its colour');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-ftcbar')).backgroundColor), RED, 'the A bar shows the colour');
  await onDisk((all) => all.split('\n').some((h) => /world/.test(h) && /(#e5484d|229, 72, 77)/i.test(h)), 'red saved');
  await frame.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(800);                                      // the debounced save and the index land
  await page.reload();
  const again = await openJournal(page);
  await again.evaluate(() => openEntry('tcsel')); await page.waitForTimeout(400);
  await again.waitForFunction(() => /world/.test(document.querySelector('.pan-textlayer').textContent));
  assert.equal(await colourOf(again, 'world'), RED, 'red survives save and reload');
  assert.notEqual(await colourOf(again, 'Hello'), RED, 'CONTROL: and only that word');
  await ctx.close();
});

test('caret only (no selection): pick red, then type; the typed text is red (caret-anchoring scar)', { skip }, async () => {
  const { ctx, page, frame } = await open('tccaret');
  const p = await wordAt(page, frame, 'world'); await page.mouse.click(p.x, p.y);
  await page.keyboard.press('End');
  assert.ok(await frame.evaluate(() => getSelection().getRangeAt(0).collapsed), 'precondition: a caret, no selection');
  await pick(frame, RED_HEX);
  await page.keyboard.type('Zed');
  assert.equal(await colourOf(frame, 'Zed'), RED, 'typed after the pick: red');
  assert.notEqual(await colourOf(frame, 'Hello'), RED, 'CONTROL: the earlier text is not');
  await ctx.close();
});

test('Default chip takes the colour back off', { skip }, async () => {
  const { ctx, page, frame } = await open('tcdef');
  const plain = await colourOf(frame, 'world');
  await selectWord(page, frame, 'world'); await pick(frame, RED_HEX);
  assert.equal(await colourOf(frame, 'world'), RED, 'precondition: red');
  await selectWord(page, frame, 'world'); await pick(frame, 'none');
  assert.equal(await colourOf(frame, 'world'), plain, 'back to the page colour');
  await ctx.close();
});

// The Custom row's native picker takes focus away from the page (iPad: the picker sheet). The selection made
// BEFORE opening the popover is the one coloured, not the collapsed caret that blur leaves behind.
test('Custom colour: focus moves to the native picker, the selected word still gets the colour', { skip }, async () => {
  const { ctx, page, frame } = await open('tccustom');
  await selectWord(page, frame, 'world');
  await frame.locator('.pan-fmt.on .pan-ftc').click(); await frame.waitForSelector('.pan-tcpop.on');
  await frame.evaluate(() => { const i = document.querySelector('.pan-tccustom'); i.focus();
    getSelection().collapse(document.querySelector('.pan-textlayer'), 0); });   // what blur does to the selection on iPad
  await page.waitForTimeout(100);                                       // its selectionchange has been handled
  await frame.evaluate(() => { const i = document.querySelector('.pan-tccustom'); i.value = '#2266dd'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.equal(await colourOf(frame, 'world'), 'rgb(34, 102, 221)', 'the word selected before the picker is coloured');
  assert.notEqual(await colourOf(frame, 'Hello'), 'rgb(34, 102, 221)', 'CONTROL: the rest is not');
  await ctx.close();
});
