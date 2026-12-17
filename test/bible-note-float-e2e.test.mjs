// The Bible note IS the Journal's note (owner 2026-12-09, iPad report on v5.57.1): maximised in its window, it shows
// the Journal's ONE floating Draw/Text panel (PANoteFloat) with 📖 moved into it, and NOT the old docked toolbar
// (title-row tools, B I U S row, bottom-right page pager). An OLD-format note (a typed string in notes{}, no
// notebook) still opens with its text: no data lost. Real web.mjs on a throwaway root (never the live node), the
// real shell and the shipped Bible. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine (1210x834, an iPad Air). [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

let port, web, browser, root;
const SLUG = 'bible';
const OLD_TEXT = 'Old typed verse note 旧笔记';
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace.example', 'apps', 'bible', f), path.join(d, f));
  const notes = path.join(root, 'workspace', 'data', SLUG, 'notes'); fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, '43-3.json'), JSON.stringify({ notes: { v16: OLD_TEXT }, draws: {} }));   // the old format
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

test('iPad 1210x834: the maximised Bible note is the Journal panel, not the old toolbar; an old note keeps its text', { skip, timeout: 120000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1210, height: 834 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
    await page.evaluate((s) => openApp(UID, s, s), SLUG);
    let frame = null;
    for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
    assert.ok(frame, 'bible frame loaded');
    await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
    await frame.evaluate(() => { bookIdx = 42; chapter = 3; document.getElementById('book-sel').value = 42; return load(); });
    await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING);
    await frame.locator('#verses .verse[data-n="16"]').click();
    await frame.locator('#top-note').click();
    await frame.waitForFunction(() => typeof rail !== 'undefined' && rail && !rail.isCollapsed('note'));
    await frame.evaluate(() => { if (!rail.isMaxed('note')) rail.toggleMax('note'); });
    await frame.waitForFunction(() => rail.isMaxed('note'));
    await frame.locator('.panf').waitFor({ state: 'visible' });
    const ui = await frame.evaluate(() => {
      const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().bottom > 1;
      const panf = document.querySelector('.panf'), r = panf.getBoundingClientRect();
      const book = document.querySelector('[data-tool="bible-passage"]');
      return {
        float: document.querySelector('.pan').classList.contains('pan-float'),
        inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        tools: ['pen', 'highlighter', 'erase'].every((t) => !!panf.querySelector(`[data-tool=${t}]`)),
        mode: !!panf.querySelector('.panf-mode'), more: !!panf.querySelector('.panf-more'),
        pagesInPanel: !!panf.querySelector('.pan-pages'),
        bookInPanel: !!book && panf.contains(book),
        oldTopBar: (() => { const t = document.querySelector('.pan-top'); return vis(t) && !t.inert ? JSON.stringify(t.getBoundingClientRect()) : false; })(),
        oldFmtOutside: [...document.querySelectorAll('.pan-fmt')].some((f) => !panf.contains(f) && vis(f)),
        text: document.querySelector('.pan-textlayer') ? document.querySelector('.pan-textlayer').innerText : '',
      };
    });
    assert.ok(ui.float, 'the pad is a float pad (the Journal\'s)');
    assert.ok(ui.inside, 'the panel is inside the viewport');
    assert.ok(ui.tools && ui.mode && ui.more, 'the Journal panel: mode, Pen, Highlighter, Eraser, ⋯');
    assert.ok(ui.pagesInPanel, 'the page controls sit in the panel, not a separate pager');
    assert.ok(ui.bookInPanel, '📖 is in the panel');
    assert.equal(ui.oldTopBar, false, 'no fixed top toolbar');
    assert.equal(ui.oldFmtOutside, false, 'no docked B I U S row outside the panel');
    assert.match(ui.text, /Old typed verse note 旧笔记/, 'the old-format note keeps its text');
    // A mouse (this context): ‹ › sit in the panel and ⋯ has no page rows (owner 2026-12-17; the Journal's suite: note-pc-pages-e2e).
    const pc = await frame.evaluate(() => { const panf = document.querySelector('.panf'), pr = panf.getBoundingClientRect();
      return ['.pan-prev', '.pan-next'].map((s) => { const b = panf.querySelector(s), r = b && b.getBoundingClientRect();
        return !!r && r.width >= 44 && r.left >= pr.left && r.right <= pr.right + 1 && r.bottom <= innerHeight; }); });
    assert.deepEqual(pc, [true, true], 'a mouse: ‹ › in the panel, 44 px, inside it');
    await frame.locator('.panf-more').click();
    assert.equal(await frame.locator('.panf-menu [data-panf=prev], .panf-menu [data-panf=next]').count(), 0, 'and ⋯ has no page rows');
    await frame.locator('.panf-more').click();
    if (process.env.PA_SHOT_DIR) await page.screenshot({ path: path.join(process.env.PA_SHOT_DIR, 'bible-note-float-1210.png') });
  } finally { await ctx.close(); }
});
