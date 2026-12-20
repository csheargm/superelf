// 冲突副本页 · Two devices type on the SAME page while offline, both reconnect (docs/adr/0065). In a REAL browser on a
// throwaway root (helpers-note-link: the real web.mjs, never the live node): two browser contexts are two devices,
// each with its own local-first store. Pins, in one flow:
//   1. both texts are kept: one on the page, the other on a page right after it titled 冲突副本 · Conflict copy;
//   2. the device that was on another page stays there through the sync (the current page does not jump);
//   3. the one-time bilingual tip shows beside the copy page's title on a phone (390 px): no sideways scroll, its ✕ is
//      at least 44 px, one tap dismisses it, and it does not come back on a reopen;
//   4. deleting the copy page sticks after the other device, which still shows the copy, types and syncs again;
//   5. Text mode keeps working on the page afterwards (that typing reaches the node).
// CONTROL (R14): the same file on the base (origin/main, before this change) fails at 1 (no copy page: ADR 0057 joins
// both texts on the page); run by hand on the test machine, see the ADR. PA_E2E_ENGINE=webkit runs it in Safari's
// engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode, textMode, pageCmd } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { OFF_CONFLICT_TITLE } from '../lib/offline-merge.mjs';

const ID = 'cpg', file = () => path.join(notesDir(), `entry-${ID}.json`);
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  fs.mkdirSync(notesDir(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ pages: [{ id: 'p0', strokes: [], images: [], pageHtml: '<div>BASE</div>' }, { id: 'p1', strokes: [], images: [], pageHtml: '<div>NEXT</div>' }] }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: ID, title: '', created: Date.now() - 1000, updated: Date.now() - 1000, preview: '' }] }));
});
after(teardown);

const sync = (p) => p.evaluate(() => PALocalSave.syncNow());   // eslint-disable-line no-undef -- the shell's own store, as its tick would
const flush = (f) => f.evaluate(async () => { await pad.flush(); });   // eslint-disable-line no-undef -- the Journal's pad
const counter = (f) => f.evaluate(() => document.querySelector('.pan-lbl').dataset.page);
const shown = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
const disk = () => { try { return readNoteJson(file()).pages; } catch { return []; } };
const onlyTip = (f, id) => f.evaluate((x) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((t) => t !== x) }), id);
async function typeAtEnd(f, word) {
  await textMode(f);
  await f.evaluate(() => { const t = document.querySelector('.pan-textlayer'), r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await f.evaluate(() => document.execCommand('insertParagraph')); await f.evaluate((w) => document.execCommand('insertText', false, w), word);
  await drawMode(f); await flush(f);
}
async function device(opts) { const ctx = await newContext(opts); const p = await ctx.newPage(); return { ctx, p, f: await openJournal(p, { touch: !!(opts && opts.hasTouch) }) }; }

test('two devices type on one page offline: one text stays, the other is a Conflict copy right after it; tip once; a delete sticks', { skip, timeout: 240000 }, async () => {
  const IPAD = { viewport: { width: 820, height: 1180 } };
  const A = await device(IPAD), B = await device(IPAD);
  let P = null;
  try {
    await A.ctx.setOffline(true); await B.ctx.setOffline(true);
    await typeAtEnd(A.f, 'FROM-A'); await typeAtEnd(B.f, 'FROM-B');
    await pageCmd(B.f, 'next'); await B.f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 2');   // B reads page 2 meanwhile
    assert.notEqual(await sync(A.p), 'ok', 'offline: nothing reaches the node');
    await A.ctx.setOffline(false); await B.ctx.setOffline(false);
    assert.equal(await sync(A.p), 'ok'); assert.equal(await sync(B.p), 'ok'); assert.equal(await sync(A.p), 'ok');
    await waitFor(() => disk().length === 3, 'the node holds the page, its copy and the next page', { timeoutMs: 20000 });
    const pg = disk(), head = `<div><b>${OFF_CONFLICT_TITLE}</b></div>`;
    assert.deepEqual([pg[0].id, pg[2].id], ['p0', 'p1'], 'the copy sits right after its page: ' + pg.map((x) => x.id).join());
    assert.ok(pg[1].pageHtml.startsWith(head), 'titled 冲突副本 · Conflict copy');
    const both = pg[0].pageHtml + pg[1].pageHtml;
    assert.ok(both.includes('FROM-A') && both.includes('FROM-B'), 'both typed texts are kept: ' + both);
    assert.ok(!(pg[0].pageHtml.includes('FROM-A') && pg[0].pageHtml.includes('FROM-B')), 'one text per page, never joined');
    assert.equal(await counter(B.f), '2 / 2', 'the sync did not move B off the page it reads');
    assert.match(await shown(B.f), /NEXT/);

    // A phone opens the note: the copy is page 2 of 3, its tip shows once, beside its title.
    P = await device({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await onlyTip(P.f, 'note-copy-page'); P.f = await openJournal(P.p, { touch: true });   // an app page shows one tip per open: a fresh open
    assert.equal(await counter(P.f), '1 / 3');
    await pageCmd(P.f, 'next'); await P.f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 3');
    await P.f.waitForFunction(() => PATips.current() === 'note-copy-page', null, { timeout: 10000 }).catch(() => { /* asserted next */ });
    const why = await P.f.evaluate(() => JSON.stringify({ comp: !!window.PANoteCopyPage, anchor: !!(window.PANoteCopyPage && PANoteCopyPage.anchor()),
      reg: PATips.registered().some((t) => t.id === 'note-copy-page'), cur: PATips.current(), seen: PATips.seen(),
      bold: [...document.querySelectorAll('.pan-textlayer b')].map((b) => b.textContent + '@' + Math.round(b.getBoundingClientRect().top)) }));
    assert.equal(await P.f.evaluate(() => PATips.current()), 'note-copy-page', 'the one-time tip shows beside the copy page: ' + why);
    await P.f.waitForSelector('.pat-tip.on', { timeout: 5000 });
    const tip = await P.f.evaluate(() => { const t = document.querySelector('.pat-tip.on'), x = t.querySelector('.pat-x').getBoundingClientRect(), r = t.getBoundingClientRect();
      return { text: t.textContent, x: [x.width, x.height], inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        sideways: document.scrollingElement.scrollWidth > innerWidth }; });
    const reg = await P.f.evaluate(() => PATips.registered().find((t) => t.id === 'note-copy-page').text);
    assert.match(reg, /^冲突副本：[^·]+ · Conflict copy: /, 'bilingual, 中文 first');
    assert.match(tip.text, /冲突副本：/, 'a 中文 device reads it in 中文 (ADR 0048): ' + tip.text);
    assert.ok(tip.x[0] >= 44 && tip.x[1] >= 44, 'its ✕ is a 44 px tap target: ' + tip.x);
    assert.deepEqual([tip.inView, tip.sideways], [true, false], 'inside a 390 px screen, no sideways scroll');
    assert.equal(await P.p.evaluate(() => document.scrollingElement.scrollWidth > innerWidth), false, 'the shell does not scroll sideways');
    await P.f.locator('.pat-tip .pat-x').tap();
    await P.f.waitForFunction(() => !PATips.current());
    // wait for the re-read list: a shell {pa:'prefs'} push sets seen to null while it re-reads (web/tips.inline.html)
    assert.ok(await P.f.waitForFunction(() => (PATips.seen() || []).includes('note-copy-page'), null, { timeout: 5000 }).then(() => true, () => false), 'one tap dismisses it for good');
    const again = await openJournal(P.p, { touch: true }); await pageCmd(again, 'next');
    await again.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 3'); await again.waitForTimeout(800);
    assert.notEqual(await again.evaluate(() => PATips.current()), 'note-copy-page', 'not again on a reopen');

    // B reopens (it now shows the copy too); A reopens and deletes the copy page with the ordinary page delete.
    B.f = await openJournal(B.p); A.f = await openJournal(A.p);
    assert.equal(await counter(B.f), '1 / 3');
    await pageCmd(A.f, 'next'); await A.f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 3');
    await A.f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
    // The trash as the user meets it: a toolbar button (wide) or the ⋯ row (narrow); either is pressed twice (arm, confirm).
    const trash = await A.f.evaluate(() => [...document.querySelectorAll('.pan-delpage')].findIndex((b) => b.getClientRects().length > 0));
    if (trash >= 0) for (let k = 0; k < 2; k++) await A.f.locator('.pan-delpage').nth(trash).click();
    else { await A.f.locator('.panf-more').click(); for (let k = 0; k < 2; k++) await A.f.locator('.panf-menu [data-panf=delpage]').click(); }   // the row stays open and is the confirm
    await A.f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page.endsWith('/ 2'));
    await flush(A.f); assert.equal(await sync(A.p), 'ok');
    await waitFor(() => disk().map((x) => x.id).join() === 'p0,p1', 'the copy page is deleted on the node', { timeoutMs: 20000 });
    // B still shows the copy; it types on page 1 in Text mode and syncs: the copy stays deleted, the typing lands.
    await typeAtEnd(B.f, 'LATER-B'); assert.equal(await sync(B.p), 'ok');
    await waitFor(() => (disk()[0] || {}).pageHtml && disk()[0].pageHtml.includes('LATER-B'), 'Text mode still types onto the page', { timeoutMs: 20000 });
    assert.equal(disk().map((x) => x.id).join(), 'p0,p1', 'the deleted copy does not come back: was ' + JSON.stringify(pg[1]) + ' now ' + JSON.stringify(disk()[1]));
  } finally { await A.ctx.close(); await B.ctx.close(); if (P) await P.ctx.close(); }
});
