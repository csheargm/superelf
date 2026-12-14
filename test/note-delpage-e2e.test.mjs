// 删除此页 · Delete page by TOUCH on a phone (390) and an iPad (820), in a REAL browser: the owner's Journal
// (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node). The pad is the shared PANote,
// so the Bible note has the same control.
// Owner report 2026-12-13: "Delete page on iPhone does not work". On a phone the trash is a ⋯ row; one tap only armed a
// HIDDEN button and closed the menu, and the "tap again" message sat behind the toolbar, so nothing seemed to happen.
// Pins: the ⋯ row stays open after the first tap and IS the confirm (red, "tap again"); the second tap deletes the page
// the counter names (checked on disk); a confirm left alone goes back and deletes nothing; every message is readable
// (clear of the toolbar and the menu, inside the viewport); the iPad's trash button confirms the same way.
// Flip view and Scroll view both. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const ARM_MS = 3000;   // the pad's confirm window (read from the product: the test only waits past it)
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
const counter = (f) => f.evaluate(() => document.querySelector('.pan-lbl').textContent.trim());
const counts = async (f, want) => { await f.waitForFunction((w) => document.querySelector('.pan-lbl').textContent.trim() === w, want, { timeout: 10000 }); };
// The page ids of the one note on this root's disk, in order.
function diskIds() {
  const d = notesDir(); if (!fs.existsSync(d)) return [];
  const out = [];
  for (const n of fs.readdirSync(d)) { if (!n.endsWith('.json') || n === 'journal.json') continue;
    try { const j = readNoteJson(path.join(d, n)); if (Array.isArray(j.pages)) out.push(j.pages.map((p) => p.id)); } catch { /* half-written: read again on the next poll */ } }
  return out.length === 1 ? out[0] : [];
}
const diskHas = (n) => waitFor(() => diskIds().length === n, `the note on disk has ${n} pages`, { timeoutMs: 10000 });
const menuTap = async (f, k) => { await f.locator('.panf-more').tap(); await f.locator(`.panf-menu [data-panf=${k}]`).tap(); };
// A message the user can READ: shown, inside the viewport, and not under the toolbar or the open ⋯ menu.
const flashSeen = async (f, re) => {
  await f.waitForFunction(() => { const e = document.querySelector('.pan-flash.on'); return !!e && +getComputedStyle(e).opacity > 0.9; }, null, { timeout: 4000 });
  const r = await f.evaluate(() => { const e = document.querySelector('.pan-flash.on'), a = e.getBoundingClientRect();
    const hit = (s) => { const o = document.querySelector(s); if (!o || !o.getClientRects().length) return false; const b = o.getBoundingClientRect();
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; };
    const top = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);   // pointer-events:none, so what is under its middle
    return { text: e.textContent, inView: a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight,
      underBar: hit('.panf'), underMenu: hit('.panf-menu.on'), covered: !!(top && top.closest('.panf, .panf-menu')) }; });
  assert.match(r.text, re, 'the message');
  assert.deepEqual([r.inView, r.underBar, r.underMenu, r.covered], [true, false, false, false], `the message can be read: in view, clear of the toolbar and the menu (${JSON.stringify(r)})`);
};
// Press report 2026-12-14: after the second tap the page was gone but the message still read "tap again to delete this page"
// (the arm message's own timer outlived the delete). The message the user sees now says what happened.
const deletedSaid = async (f) => { await flashSeen(f, /此页已删除|Page deleted/);
  assert.doesNotMatch(await f.evaluate(() => document.querySelector('.pan-flash').textContent), /再点一次|Tap again/, 'no stale "tap again" after the page is gone');
  if (process.env.PA_SHOT_DIR) await f.page().screenshot({ path: path.join(process.env.PA_SHOT_DIR, `delpage-${f.page().viewportSize().width}.png`) }); };   // looked at by hand: not part of the pass
const scrollView = async (f, on) => { if ((await f.evaluate(() => document.querySelector('.pan').classList.contains('pans-on'))) === on) return;
  if (await f.evaluate(() => !!document.querySelector('.panf-scroll').getClientRects().length)) await f.locator('.panf-scroll').tap(); else await menuTap(f, 'scroll');
  await f.waitForFunction((o) => document.querySelector('.pan').classList.contains('pans-on') === o, on, { timeout: 10000 }); await f.waitForTimeout(600); };
// Add pages up to `upTo` (each add lands on the new last page). A note left with pages by the test before has at most upTo - 1.
const addPages = async (f, upTo) => { for (let n = +(await counter(f)).split('/')[1]; n < upTo; n++) { await menuTap(f, 'add'); await counts(f, `${n + 1} / ${n + 1}`); await f.waitForTimeout(400); } };
const row = (f) => f.evaluate(() => { const b = document.querySelector('.panf-menu.on [data-panf=delpage]'); if (!b) return null;
  const r = b.getBoundingClientRect(); return { text: b.textContent, red: getComputedStyle(b).backgroundColor, armed: b.classList.contains('pan-delconfirm'),
    inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, h: r.height }; });

// One round on a phone: ⋯ → 删除此页 (stays open, the row turns into the confirm) → the same row again → the page is gone.
async function phoneDelete(f) {
  if (await f.evaluate(() => !!document.querySelector('.panf-menu.on'))) await f.locator('.panf-menu [data-panf=delpage]').tap(); else await menuTap(f, 'delpage');
  await f.waitForFunction(() => { const b = document.querySelector('.panf-menu.on [data-panf=delpage]'); return !!b && b.classList.contains('pan-delconfirm'); }, null, { timeout: 4000 });
  const r = await row(f);
  assert.match(r.text, /再点一次确认删除|Tap again to delete/, 'the row now asks for the second tap');
  assert.ok(r.inView && r.h >= 44, `the confirm row is on screen, a 44 px target (${JSON.stringify(r)})`);
  assert.notEqual(r.red, 'rgba(0, 0, 0, 0)', 'and it is filled (the danger colour)');
  await f.locator('.panf-menu [data-panf=delpage]').tap();
}

test('phone 390 touch: ⋯ → Delete page, tap the SAME row again, the page is gone (flip and scroll view)', { skip, timeout: 240000 }, async () => {
  const ctx = await newContext(PHONE); const p = await ctx.newPage(); const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  assert.equal(await f.evaluate(() => document.querySelector('.panf .pan-delpage').getClientRects().length), 0, 'a phone has no trash on the toolbar: the ⋯ row is the only way');

  // Today's one page: the row says what a second tap does (clear it), where the user can read it; no "Last page" dead end.
  assert.equal(await counter(f), '1 / 1');
  await menuTap(f, 'delpage'); await flashSeen(f, /这一页不能删除|This page stays/);
  assert.match((await row(f)).text, /再点一次清空此页|Tap again to clear this page/, 'the armed row says it will clear the page');
  await f.locator('.panf-menu [data-panf=delpage]').tap(); await flashSeen(f, /此页已清空|Page cleared/);
  assert.equal(await counter(f), '1 / 1', 'today\'s page stays');
  await f.waitForTimeout(2400);

  for (const scroll of [false, true]) {
    await scrollView(f, scroll);
    await addPages(f, 3); await diskHas(3);
    const ids = diskIds();
    // A confirm left alone goes back (and says so by its look); nothing is deleted.
    await menuTap(f, 'delpage');
    await f.waitForFunction(() => !!document.querySelector('.panf-menu.on [data-panf=delpage].pan-delconfirm'), null, { timeout: 4000 });
    await f.waitForTimeout(ARM_MS + 500);
    const back = await row(f);
    assert.ok(back && !back.armed && /删除此页|Delete page/.test(back.text), `left alone, the row goes back to Delete page (${JSON.stringify(back)})`);
    assert.equal(await counter(f), '3 / 3', 'nothing deleted');
    await phoneDelete(f);   // the menu is still open: the same row, two taps; the last page (3 / 3)
    await counts(f, '2 / 2'); await diskHas(2);
    await deletedSaid(f);
    assert.deepEqual(diskIds(), ids.slice(0, 2), `${scroll ? 'scroll' : 'flip'} view: the page the counter named (3 / 3) is the one deleted`);
    assert.equal(await f.evaluate(() => !!document.querySelector('.panf-menu.on')), false, 'the menu closes once the page is deleted');
  }
  await ctx.close();
});

test('iPad 820 touch: the trash turns red, the message is readable, a second tap deletes (flip and scroll view)', { skip, timeout: 240000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage(); const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  const trash = f.locator('.panf .pan-delpage');
  for (const scroll of [false, true]) {
    await scrollView(f, scroll);
    await addPages(f, 3); await diskHas(3);
    const ids = diskIds();
    assert.equal(await counter(f), '3 / 3'); await menuTap(f, 'prev'); await counts(f, '2 / 3'); await f.waitForTimeout(600);   // the MIDDLE page
    assert.equal(await f.locator('.panf-menu [data-panf=delpage]').count(), 0, 'the iPad has the trash on the toolbar, not a second copy in ⋯');
    await trash.tap();
    await f.waitForFunction(() => document.querySelector('.panf .pan-delpage').classList.contains('pan-delconfirm'), null, { timeout: 4000 });
    await flashSeen(f, /再点一次删除此页|Tap again to delete this page/);
    assert.doesNotMatch(await f.evaluate(() => document.querySelector('.pan-flash').textContent), /✕/, 'the message names no ✕: the control is a trash can');
    await trash.tap();
    await counts(f, '2 / 2'); await diskHas(2);
    await deletedSaid(f);
    assert.deepEqual(diskIds(), [ids[0], ids[2]], `${scroll ? 'scroll' : 'flip'} view: the middle page (2 / 3) is the one deleted`);
  }
  // Down to one page (today's note): the trash says it will CLEAR the page; left alone, it clears nothing.
  await f.waitForTimeout(2400);   // the last message has gone
  await trash.tap(); await f.waitForFunction(() => document.querySelector('.panf .pan-delpage').classList.contains('pan-delconfirm'));
  await trash.tap(); await counts(f, '1 / 1'); await diskHas(1); await f.waitForTimeout(2400);
  await trash.tap(); await flashSeen(f, /这一页不能删除|This page stays/);
  assert.match(await f.evaluate(() => document.querySelector('.panf .pan-delpage').title), /再点一次清空此页|Tap again to clear this page/, 'armed to clear (the device shows one language)');
  await f.waitForTimeout(ARM_MS + 500);
  assert.equal(await f.evaluate(() => document.querySelector('.panf .pan-delpage').classList.contains('pan-delconfirm')), false, 'a slow confirm goes back');
  await diskHas(1);
  await ctx.close();
});
