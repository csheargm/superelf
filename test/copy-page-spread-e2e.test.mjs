// 冲突副本页的提示 · The Conflict copy tip in the two-page spread (docs/adr/0065, web/note-copypage.inline.html). In a REAL
// browser on a throwaway root (helpers-note-link: the real web.mjs, never the live node). A note holds a page, its
// Conflict copy right after it and one more page; page 1 is live, so the copy is the RIGHT-HAND page of the 1–2 spread,
// a picture with no title element on screen. Pins, per screen (iPad landscape 1180x820 touch, a 1280x800 laptop):
//   the one-time tip shows, beside the copy page, inside the viewport, over no control; one tap on its 44 px ✕ dismisses
//   it; it does not come back after a reload.
// CONTROL (R14): before this fix the tip's anchor checked only the vertical position and took the print renderer's
// hidden text layer (x -10000), so PATips refused it and this file failed at "the tip shows" (run locally, both engines).
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { OFF_CONFLICT_TITLE } from '../lib/offline-merge.mjs';

const ID = 'cps', TIP = 'note-copy-page';
const pg = (id, html) => ({ id, strokes: [], images: [], pageHtml: html });
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  fs.mkdirSync(notesDir(), { recursive: true });
  const pages = [pg('p0', '<div>BASE</div>'), pg('p0c', `<div><b>${OFF_CONFLICT_TITLE}</b></div><div>OTHER</div>`), pg('p1', '<div>NEXT</div>')];
  fs.writeFileSync(path.join(notesDir(), `entry-${ID}.json`), JSON.stringify({ pages }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: ID, title: '', created: Date.now() - 1000, updated: Date.now() - 1000, preview: '' }] }));
});
after(teardown);

// Page 1 live, the spread showing the copy as its right-hand picture (the list-closing tap may have made page 2 live).
async function onPageOne(f) {
  await f.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: 15000 });
  await f.evaluate(() => pad.goPage(0));   // eslint-disable-line no-undef -- the Journal's pad
  await f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '1 / 3');
  await f.waitForTimeout(300);   // the spread re-lays out for the new live page (one frame or two); guessed margin
}
// The tip as drawn, and every visible control it overlaps (its own ✕ aside).
const tipBox = (f) => f.evaluate(() => {
  const t = document.querySelector('.pat-tip.on'); if (!t) return null;
  const r = t.getBoundingClientRect(), x = t.querySelector('.pat-x').getBoundingClientRect(), pic = document.querySelector('.pnsp-pic').getBoundingClientRect();
  const over = [...document.querySelectorAll('button,a[href],input,select,textarea,summary,[role=button]')].filter((c) => !t.contains(c)).filter((c) => {
    const b = c.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(c).visibility !== 'hidden' && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top; })
    .map((c) => c.className || c.tagName);
  return { inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, x: [x.width, x.height], over,
    beside: r.right > pic.left && r.left < pic.right, text: t.textContent };
});

for (const [name, opts] of [['iPad landscape 1180x820 touch', { viewport: { width: 1180, height: 820 }, hasTouch: true }], ['laptop 1280x800', { viewport: { width: 1280, height: 800 } }]]) {
  test(`${name}: the Conflict copy on the right of the spread gets its tip once, one tap dismisses it`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext(opts), p = await ctx.newPage(), touch = !!opts.hasTouch;
    try {
      let f = await openJournal(p, { touch });
      // Every other tip seen, this one not (the account's tipsSeen is shared by both tests), then a fresh open.
      await f.evaluate(async () => { await PATips.whenIdle(); if (PATips.current()) await PATips.dismiss(); });   // eslint-disable-line no-undef
      await f.evaluate((x) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((t) => t !== x) }), TIP);   // eslint-disable-line no-undef
      f = await openJournal(p, { touch });
      await onPageOne(f);
      await f.evaluate(() => PATips.check());   // eslint-disable-line no-undef
      await f.waitForFunction((x) => PATips.current() === x, TIP, { timeout: 10000 }).catch(() => { /* asserted next */ });   // eslint-disable-line no-undef
      const why = await f.evaluate(() => JSON.stringify({ cur: PATips.current(), seen: PATips.seen(), anchor: String(PANoteCopyPage.anchor() && PANoteCopyPage.anchor().className) }));   // eslint-disable-line no-undef
      assert.equal(await f.evaluate(() => PATips.current()), TIP, 'the tip shows beside the copy page: ' + why);   // eslint-disable-line no-undef
      assert.equal(await f.evaluate(() => document.querySelector('.pan-lbl').dataset.page), '1 / 3', 'page 1 stayed live: the copy is the picture');
      await f.waitForSelector('.pat-tip.on', { timeout: 5000 });
      const t = await tipBox(f);
      if (process.env.COPY_SHOT) await p.screenshot({ path: path.join(process.env.COPY_SHOT, `copy-tip-${opts.viewport.width}.png`) });   // optional: a picture to look at
      assert.equal(t.inView, true, 'inside the viewport');
      assert.equal(t.beside, true, 'beside the copy page (over its column)');
      assert.deepEqual(t.over, [], 'covers no control');
      assert.ok(t.x[0] >= 44 && t.x[1] >= 44, 'its ✕ is a 44 px tap target: ' + t.x);
      assert.match(t.text, /冲突副本：/, 'a 中文 device reads it in 中文');
      if (touch) await f.locator('.pat-tip .pat-x').tap(); else await f.locator('.pat-tip .pat-x').click();
      await f.waitForFunction(() => !PATips.current());   // eslint-disable-line no-undef
      // A shell {pa:'prefs'} push sets seen to null while it re-reads the list (web/tips.inline.html), so wait for the
      // re-read list rather than reading it once (CI 50572901977: null right after the tap).
      const stored = await f.waitForFunction((x) => (PATips.seen() || []).includes(x), TIP, { timeout: 5000 }).then(() => true, () => false);   // eslint-disable-line no-undef
      assert.ok(stored, 'one tap stores it as seen: ' + JSON.stringify(await f.evaluate(() => PATips.seen())));   // eslint-disable-line no-undef
      assert.equal(await f.evaluate(() => document.querySelectorAll('.pat-tip.on').length), 0, 'gone from the screen');

      // seen() changes synchronously. Reloading before the account write completes can cancel it.
      const saved = await f.evaluate(async () => {
        await window.PATips.whenIdle();
        return window.PAAppPrefs.read();
      });
      assert.ok(saved.ok && saved.prefs.tipsSeen.includes(TIP), 'the account remembers the dismissal');
      f = await openJournal(p, { touch });   // openJournal already reloads the shell
      await onPageOne(f); await f.evaluate(() => PATips.check()); await f.waitForTimeout(800);   // eslint-disable-line no-undef
      assert.notEqual(await f.evaluate(() => PATips.current()), TIP, 'not again after a reload');   // eslint-disable-line no-undef
    } finally { await ctx.close(); }
  });
}
