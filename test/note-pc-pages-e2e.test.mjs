// 电脑上的翻页按钮 · On a PC (a mouse) the floating panel holds ‹ n/m › and ⋯ has no 上一页 / 下一页 rows (owner 2026-12-17:
// one click a page turn instead of two). A touch device keeps the ⋯ rows and gets no buttons.
// INVARIANTS, the shipped Journal on a throwaway root (helpers-note-link: never the live node), generated data:
//   1. a mouse: ‹ › and the page count are in the panel, inside it and the viewport, 44 px targets, bilingual 中文 first,
//      nothing in the panel overlapping; ⋯ lists no prev / next rows; a click turns the page as the ⋯ row did (the SAME
//      pad button), in portrait (one page) and in the landscape spread (two pages); disabled as the pad says;
//   2. touch: no ‹ › in the panel, the ⋯ rows are there, disabled on the first page, and they turn the page;
//   3. the one-time tip beside ›: it waits while ⋯ is open, shows once, one tap dismisses it, and it stays gone.
// Both engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). PA_SHOT_DIR=<dir> saves screenshots to look at. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SHOT = process.env.PA_SHOT_DIR || '';
const TIP = 'note-page-btns';
const TURN_MS = 10000;   // a turn (flip or curl) has landed: 10 s, as the other page-turn suites' waits under load (guessed margin)
const Y = new Date().getFullYear();
let PANoteFloatTXT = null;   // the component's own strings, read in the page once
const pg = (i) => ({ id: `a${i}`, created: 1, updated: 1, strokes: [], pageHtml: `<div>page ${i + 1}</div>`, images: [] });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const created = new Date(Y, 0, 1, 9).getTime();   // the year's first day: no earlier day to step back into
  fs.writeFileSync(path.join(d, 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [0, 1, 2, 3].map(pg) }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'a', title: 'a', created, updated: created, preview: '', pc: 4 }] }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

async function open(opts, { tips = false } = {}) {
  const ctx = await newContext(opts), page = await ctx.newPage();
  const frame = await openJournal(page, { touch: !!opts.hasTouch });
  if (!tips) await frame.evaluate(async () => { await PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }); if (PATips.current()) PATips.dismiss(); });
  await frame.evaluate(async () => { await openEntry('a'); await pad.goPage(0); });
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '1 / 4', null, { timeout: TURN_MS });
  PANoteFloatTXT = await frame.evaluate(() => ({ prev: PANoteFloat.TXT.prev, next: PANoteFloat.TXT.next }));
  return { ctx, page, frame };
}
const live = (f) => f.evaluate(() => document.querySelector('.pan-lbl').dataset.page);
const reach = (f, want) => f.waitForFunction((w) => document.querySelector('.pan-lbl').dataset.page === w && !pad.turning(), want, { timeout: TURN_MS });
// What the panel shows of the page controls, and whether anything in it overlaps.
const panel = (f) => f.evaluate(() => {
  const el = document.querySelector('.panf'), pr = el.getBoundingClientRect(), box = (s) => { const b = el.querySelector(s);
    if (!b || !b.getClientRects().length) return null; const r = b.getBoundingClientRect();
    return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, off: !!b.disabled, title: b.title || '', aria: b.getAttribute('aria-label') || '', text: b.textContent.trim() }; };
  const flat = (k) => k.parentElement === el || getComputedStyle(k.parentElement).display === 'contents';   // the panel's own items (hosted rows are display:contents)
  const kids = [...el.querySelectorAll('.panf>*, .panf>*>*')].filter((k) => flat(k) && getComputedStyle(k).display !== 'contents' && k.getClientRects().length).map((k) => k.getBoundingClientRect());
  let overlap = 0; for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) { const a = kids[i], b = kids[j];
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlap++; }
  return { prev: box('.pan-prev'), lbl: box('.pan-lbl'), next: box('.pan-next'), overlap, bar: { x: pr.left, y: pr.top, r: pr.right, b: pr.bottom, h: pr.height }, vw: innerWidth, vh: innerHeight };
});
const menuRows = async (f) => { await f.locator('.panf-more').click();
  const rows = await f.evaluate(() => [...document.querySelectorAll('.panf-menu [data-panf]')].map((b) => b.dataset.panf + (b.disabled ? ':off' : '')));
  await f.locator('.panf-more').click(); return rows; };
const shot = async (page, name) => { if (SHOT) await page.screenshot({ path: path.join(SHOT, `${ENGINE}-${name}.png`) }); };
const inside = (v, what) => {
  for (const k of ['prev', 'lbl', 'next']) { const b = v[k]; assert.ok(b, `${what}: ${k} shows in the panel`);
    assert.ok(b.x >= v.bar.x - 1 && b.r <= v.bar.r + 1 && b.y >= v.bar.y - 1 && b.b <= v.bar.b + 1, `${what}: ${k} inside the panel ${JSON.stringify({ b, bar: v.bar })}`);
    assert.ok(b.x >= 0 && b.r <= v.vw && b.y >= 0 && b.b <= v.vh, `${what}: ${k} inside the viewport`); }
  for (const k of ['prev', 'next']) assert.ok(v[k].w >= 44 && v[k].h >= 44, `${what}: ${k} is a 44 px target (${v[k].w}x${v[k].h})`);
  assert.equal(v.overlap, 0, `${what}: nothing in the panel overlaps`);
};

test(`[webkit-ci] ${ENGINE} PC portrait 820x1180: ‹ › in the panel turn the page; ⋯ has no page rows`, { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await open({ viewport: { width: 820, height: 1180 } });
  try {
    assert.equal(await frame.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), true, 'CONTROL (R14): this context is a mouse');
    let v = await panel(frame); inside(v, '820 portrait'); await shot(page, 'pc-820');
    assert.deepEqual([PANoteFloatTXT.prev, PANoteFloatTXT.next], ['上一页 · Previous page', '下一页 · Next page'].map((x) => x));
    assert.match(v.prev.title, /^上一页/); assert.match(v.next.aria, /^下一页/);   // a zh-CN device shows the 中文 side of the bilingual label
    assert.equal(v.lbl.text, '1 / 4', 'the compact page count');
    assert.deepEqual([v.prev.off, v.next.off], [true, false], 'on the first page of the first day: ‹ off, › on');
    const rows = await menuRows(frame);
    assert.ok(rows.length > 3 && !rows.some((r) => /^(prev|next)\b/.test(r)), `⋯ lists no 上一页 / 下一页 rows (${rows})`);
    await frame.locator('.panf .pan-next').click(); await reach(frame, '2 / 4');
    await frame.locator('.panf .pan-next').click(); await reach(frame, '3 / 4');
    await frame.locator('.panf .pan-prev').click(); await reach(frame, '2 / 4');
    v = await panel(frame); assert.equal(v.lbl.text, '2 / 4'); assert.equal(v.prev.off, false, 'past the first page ‹ is on');
  } finally { await ctx.close(); }
});

for (const [W, H] of [[1280, 800], [1920, 1080]]) {
  test(`[webkit-ci] ${ENGINE} PC landscape ${W}x${H}: ‹ › turn the two-page spread`, { skip, timeout: 180000 }, async () => {
    const { ctx, page, frame } = await open({ viewport: { width: W, height: H } });
    try {
      await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: 15000 });
      let v = await panel(frame); inside(v, `${W} spread`); await shot(page, `pc-${W}`);
      assert.equal(v.lbl.text, '1–2 / 4', 'the spread\'s count names both pages');
      assert.ok(v.bar.h < 60, `one row of buttons at ${W} px (${v.bar.h})`);
      await frame.locator('.panf .pan-next').click(); await reach(frame, '3 / 4');
      v = await panel(frame); assert.equal(v.lbl.text, '3–4 / 4', 'one click: the next spread');
      await frame.locator('.panf .pan-prev').click(); await reach(frame, '1 / 4');
      assert.equal((await panel(frame)).prev.off, true, 'back on the first spread ‹ is off again');
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} touch 1180x820: no ‹ › in the panel; the ⋯ rows stay and turn the page`, { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await open({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  try {
    assert.equal(await frame.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), false, 'CONTROL (R14): this context is touch');
    const v = await panel(frame); await shot(page, 'touch-1180');
    assert.deepEqual([v.prev, v.lbl, v.next], [null, null, null], 'no page buttons in the panel');
    const rows = await menuRows(frame);
    assert.ok(rows.includes('prev:off') && rows.includes('next'), `⋯ keeps 上一页 (off on the first page) and 下一页 (${rows})`);
    await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=next]').click();
    await reach(frame, '3 / 4');   // the landscape spread: one row press turns two pages, as before
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} PC 1280x800: the one-time tip beside ›, waiting while ⋯ is open, shown once`, { skip, timeout: 180000 }, async () => {
  const opts = { viewport: { width: 1280, height: 800 } };
  let { ctx, page, frame } = await open(opts);   // every tip seen; then ⋯ opens and only this one is unseen again
  try {
    await frame.locator('.panf-more').click();
    await frame.evaluate(async (id) => { await PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== id) }); }, TIP);
    await frame.waitForFunction((id) => { const s = PATips.seen(); return !!s && !s.includes(id); }, TIP, { timeout: 8000 });
    await frame.evaluate(() => PATips.check()); await page.waitForTimeout(800);
    assert.equal(await frame.evaluate(() => document.querySelector('.panf-menu').classList.contains('on')), true, 'CONTROL (R14): ⋯ is still open');
    assert.notEqual(await frame.evaluate(() => PATips.current()), TIP, 'not while ⋯ is open');
    await frame.locator('.panf-more').click();   // closed: the tip follows by itself (no check() call)
    await frame.waitForFunction((id) => PATips.current() === id, TIP, { timeout: 8000 }).catch(() => { /* asserted next */ });
    assert.equal(await frame.evaluate(() => PATips.current()), TIP, 'the tip shows once ⋯ is closed');
    const tip = await frame.evaluate(() => { const t = document.querySelector('.pat-tip'), r = t.getBoundingClientRect(), n = document.querySelector('.panf .pan-next').getBoundingClientRect();
      return { text: t.textContent, near: Math.hypot((r.left + r.right) / 2 - (n.left + n.right) / 2, (r.top + r.bottom) / 2 - (n.top + n.bottom) / 2), inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; });
    assert.match(tip.text, /^新功能：点 ‹ › 直接翻页/, '中文 first (a zh-CN device shows the 中文 side)');
    assert.ok(tip.inView && tip.near < 400, `beside › and on screen (${JSON.stringify(tip)})`);
    await shot(page, 'tip-1280');
    await frame.locator('.pat-tip').click();   // one tap dismisses it
    await frame.waitForFunction(() => !document.querySelector('.pat-tip'), null, { timeout: 4000 });
    await frame.waitForFunction((id) => (PATips.seen() || []).includes(id), TIP, { timeout: 4000 });
    await frame.evaluate(() => PATips.whenIdle());   // the dismissal's account write has gone out
    await frame.waitForFunction(async (id) => { const r = await PAAppPrefs.read(); return r.ok && (r.prefs.tipsSeen || []).includes(id); }, TIP, { timeout: 8000, polling: 200 });
    await ctx.close();
    ({ ctx, page, frame } = await open(opts, { tips: true }));
    await frame.evaluate(async () => { await PATips.whenIdle(); PATips.check(); await PATips.whenIdle(); });
    await page.waitForTimeout(800);
    assert.notEqual(await frame.evaluate(() => PATips.current()), TIP, 'opened again: the tip does not come back');
    assert.ok(await frame.evaluate((id) => (PATips.seen() || []).includes(id), TIP), 'stored as seen on the account');
  } finally { await ctx.close(); }
});
