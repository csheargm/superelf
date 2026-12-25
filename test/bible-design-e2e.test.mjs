// [webkit-ci] A saved verse conversation exercises real Add to notes without a model or external traffic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip } from './helpers-note-link.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';
import { rmTemp } from './helpers-tmp.mjs';

for (const tablet of [true, false]) {
  const device = tablet ? 'tablet' : 'phone';
  test(`[webkit-ci] Bible ${device}: add an answer to a verse note, then reopen it`, { skip, timeout: 180000 }, async () => {
    const bib = await startBible();
    try {
      const ws = path.join(bib.root, 'workspace'), id = 'biblestudy1';
      const notes = path.join(ws, 'data', 'bible', 'notes'), convos = path.join(ws, 'conversations');
      fs.mkdirSync(notes, { recursive: true });
      fs.mkdirSync(convos, { recursive: true });
      fs.writeFileSync(path.join(notes, '43-3.json'), JSON.stringify({ notes: { v1: 'My reflection' }, draws: {}, chat: { v1: id } }));
      fs.writeFileSync(path.join(convos, id + '.json'), JSON.stringify({ id, title: 'John 3:1', app: 'bible', updated: Date.now(),
        messages: [{ role: 'me', text: 'Who was Nicodemus?' }, { role: 'md', text: '**Nicodemus** was a Pharisee and a member of the Jewish ruling council.' }] }));
      const viewport = tablet ? { width: 1180, height: 820 } : { width: 390, height: 844 };
      const ctx = await bib.browser.newContext({ viewport, hasTouch: true });
      const { page, frame } = await openBible(bib, ctx);
      const verse = '.verse[data-n="1"]', text = '.pan-textlayer:visible';
      await frame.evaluate(() => PAAppBar.hold(true));
      if (tablet) assert.ok((await frame.locator(verse + ' .bm-space').boundingBox()).width > 480, 'room for handwriting');
      await frame.locator(verse + ' .ven').click();
      await frame.locator('#top-ai').click();
      await frame.locator('.pac-to-note:visible').waitFor();
      if (process.env.BOOK_SHOT) await page.screenshot({ path: path.join(process.env.BOOK_SHOT, `Bible-Ask-Elf-${device}.png`) });
      await frame.locator('.pac-to-note:visible').click();
      const body = frame.locator(text);
      await body.getByText('Nicodemus', { exact: true }).waitFor({ timeout: 10000 });
      assert.match(await body.innerText(), /My reflection\s+Nicodemus/);
      if (tablet) {
        const leaf = await frame.locator(verse + ' .ven').boundingBox();
        const panel = await frame.locator('.paw-float:has(.pan-textlayer):visible').boundingBox();
        assert.ok(leaf.x + leaf.width <= panel.x, 'the floating note leaves both translations readable');
        const grip = await frame.locator('.paw-float:has(.pan-textlayer) .paw-h[data-d=w]').boundingBox();
        const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 50, y, { steps: 5 });
        await page.mouse.up();
        const resized = await frame.locator('.paw-float:has(.pan-textlayer):visible').boundingBox();
        assert.ok(resized.width < panel.width - 30, 'dragging the grip makes space for the reader');
      }
      assert.equal(await frame.evaluate(() => chatData.onAddToNote('Wrong chapter', 'v1', 'notes/43-4.json')), false);
      assert.ok((await frame.evaluate(() => drawPad.flush())).ok);
      await page.evaluate(() => PALocalSave.syncNow());
      await page.close();
      const opened = await openBible(bib, ctx);
      await opened.frame.locator(verse + ' .ven').click();
      await opened.frame.locator('#top-note').click();
      const saved = opened.frame.locator(text);
      await saved.getByText('Nicodemus', { exact: true }).waitFor({ timeout: 10000 });
      assert.match(await saved.innerText(), /My reflection\s+Nicodemus/);
      assert.doesNotMatch(await saved.innerText(), /Wrong chapter/);
      if (process.env.BOOK_SHOT) await opened.page.screenshot({ path: path.join(process.env.BOOK_SHOT, `Bible-study-${device}.png`) });
    } finally {
      await bib.stop();
      rmTemp(bib.root);
    }
  });
}
