// A tap on a Journal list ROW opens that note, in a REAL browser, by touch: the owner's Journal (workspace/apps/notes)
// on a throwaway root (helpers-note-link: never the live node, generated data only). [webkit-ci]
// Press report 2026-12-14: the row's #tag chips are <button>s, so the touch floor (web/touch-base.css, 44px) made them
// 44px tall; they filled the middle of the row, and a tap there ran a tag search (box '#prayer') instead of opening
// the note; in Select mode it searched instead of ticking. Intended (web/drawer-tags.inline.html, note-features.md B):
// a tap ON a chip searches its tag; the rest of the row is the row's. In Select mode every tap on a row ticks it.
// Pins: the row's middle opens the note; a chip is chip-sized on the row; a tap right on a chip still searches;
// in Select mode a tap on the chip ticks the row. iPad 820 and phone 390.
// Review 2026-12-14: with the type chip and 3+ tags the chips wrapped onto 2 lines that filled the row's middle band,
// so a finger tap at the EXACT centre still searched '#prayer' (WebKit 390: the centre was on a chip; Chromium: the chips
// began 2 px below it and touch adjustment snapped onto them). Each note now carries 5 tags, the chips stay on ONE line,
// the centre is clear of every chip by a finger's margin, and the tap is at the exact centre.
// Whole-build test 2026-12-14: on that one line a tag that did not fit wrapped out of sight with no "+n" ('#prayer #family'
// showed only '#prayer'). Pin: on every row each tag is seen whole or counted in "+n", for 1, 2, 3 and 5 tags.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, journalToday, journalContext as newContext, openJournal, notesDir } from './helpers-note-link.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
// Three typed notes, each with #tags in its text (the node's index reads them; the rows show them as chips).
const FIVE = '#prayer #family #grace #hope #love';
function seed(tag, texts = [FIVE, FIVE, FIVE]) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const now = journalToday;
  const list = texts.map((t, i) => ({ id: `${tag}n${i + 1}`, created: now - (i + 1) * 3600000, text: t,
    pages: [{ id: `${tag}p${i + 1}`, strokes: [], images: [], pageHtml: `<div>${t}</div><div>Note ${i + 1} body</div>` }] }));
  for (const n of list) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: list.map((n) => ({ id: n.id, title: `Note ${n.id}`, created: n.created, updated: n.created, preview: `${n.text} Note body`, pc: 1 })) }));
  return list;
}
const box = (f) => f.evaluate(() => document.querySelector('.pac-q').value);
// The row's exact centre, as a finger aims at a row: what is under it, how far the nearest chip is, how tall the chips
// are and how many lines the SEEN ones take.
const middle = (f, id) => f.evaluate((i) => { const row = document.querySelector(`.pac-lrow[data-id="${i}"]`), r = row.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2, hit = document.elementFromPoint(cx, cy);
  const grp = row.querySelector('.pac-ltagrow'), gb = grp ? grp.getBoundingClientRect().bottom : Infinity;
  const rects = [...row.querySelectorAll('.pac-ltag')].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0 && c.top < gb);   // a tag that wrapped out of the group's one line, or was folded into +n, is not seen, not tappable
  const gap = Math.min(...rects.map((c) => Math.max(c.top - cy, cy - c.bottom, c.left - cx, cx - c.right)));
  return { onChip: !!(hit && hit.closest('.pac-ltag')), gap, chips: rects.map((c) => c.height), lines: new Set(rects.map((c) => Math.round(c.top))).size,
    centre: { x: cx - r.left, y: cy - r.top } }; }, id);
const FINGER_MARGIN = 8;   // px a centre tap must clear a chip by: Chromium's touch adjustment snapped a tap 2 px off a chip onto it (measured)
const NEAR_CHIP = 6;   // px above a row's chips: inside Chromium's touch adjustment (measured 2026-12-14: 9 px snapped onto the chip, 11 px did not)

async function openList(f, p) {
  if (!(await f.evaluate(() => !!document.querySelector('.pac-drawerhost.on')))) await f.evaluate(() => drawer.open());
  await f.waitForFunction(() => document.querySelectorAll('.pac-lrow .pac-ltag').length >= 3, null, { timeout: 20000 });   // the chips arrive from the node's index
  await p.waitForTimeout(300);
}

async function run(size, tag) {
  const [n1, n2, n3] = seed(tag, [FIVE, '#prayer', FIVE]);   // n2's one tag fits the narrow iPad drawer (5 fold into +5 there): the chip taps below go to it
  const ctx = await newContext(size); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  await f.evaluate((id) => openEntry(id), n2.id); await f.waitForFunction((id) => curId === id, n2.id);
  await openList(f, p);
  if (process.env.PA_SHOT_DIR) await p.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `chips-${tag}.png`) });   // looked at by hand: not part of the pass
  // 1. The middle of another note's row opens THAT note; no search starts.
  const m = await middle(f, n1.id);
  assert.equal(m.onChip, false, `the row's middle is the row, not a chip (${JSON.stringify(m)})`);
  const m2 = await middle(f, n2.id);
  assert.ok(m2.chips.length && [...m.chips, ...m2.chips].every((h) => h < 30), `a row chip is chip-sized, not the 44px button floor (${JSON.stringify([m.chips, m2.chips])})`);
  assert.ok(m.gap >= FINGER_MARGIN, `the row's centre clears every chip by ${FINGER_MARGIN}px (${JSON.stringify(m)})`);
  await f.locator(`.pac-lrow[data-id="${n1.id}"]`).tap({ position: m.centre });
  await p.waitForTimeout(1500);
  const after = await f.evaluate(() => ({ open: curId, box: document.querySelector('.pac-q').value }));
  assert.deepEqual(after, { open: n1.id, box: '' }, 'a tap at the row\'s exact centre opens that note and runs no tag search');
  // 1b. A tap just ABOVE a row's chips (off them, but inside the browser's touch adjustment) is still the row's: it opens
  // that note. CI's Linux fonts put the centre 8-10 px from the chips, and Chromium moved that tap's click onto '#prayer'.
  await openList(f, p);
  const near = await f.evaluate(([i, d]) => { const r = document.querySelector(`.pac-lrow[data-id="${i}"]`), rb = r.getBoundingClientRect(), g = r.querySelector('.pac-ltagrow').getBoundingClientRect();
    const pos = { x: g.left + g.width / 2 - rb.left, y: g.top - d - rb.top }, h = document.elementFromPoint(rb.left + pos.x, rb.top + pos.y);
    return { pos, onChip: !!(h && h.closest('.pac-ltag')) }; }, [n3.id, NEAR_CHIP]);
  assert.equal(near.onChip, false, `the point ${NEAR_CHIP}px above the chips is off them (${JSON.stringify(near)})`);
  await f.locator(`.pac-lrow[data-id="${n3.id}"]`).tap({ position: near.pos });
  await p.waitForTimeout(1500);
  assert.deepEqual(await f.evaluate(() => ({ open: curId, box: document.querySelector('.pac-q').value })), { open: n3.id, box: '' },
    'a tap just above a row\'s chips opens that note and runs no tag search');
  // 2. CONTROL: a tap right ON a chip is the chip's own action: the box searches its tag.
  await openList(f, p);
  await f.locator(`.pac-lrow[data-id="${n2.id}"] .pac-ltag[data-tag="prayer"]`).tap();
  await f.waitForFunction(() => document.querySelector('.pac-q').value === '#prayer', null, { timeout: 5000 });
  await f.evaluate(() => { const q = document.querySelector('.pac-qx'); if (q) q.click(); });
  await f.waitForFunction(() => document.querySelector('.pac-q').value === '', null, { timeout: 5000 });
  // 3. Select mode: a tap on a row's chip ticks the row (Select is for picking rows, never a search).
  await f.locator('.pac-dmore:visible').first().tap();
  await f.locator('button:visible', { hasText: /多选|Select/ }).first().tap();
  await f.waitForFunction(() => document.querySelector('.pac-list').classList.contains('pac-multi'), null, { timeout: 5000 });
  await f.waitForFunction(() => document.querySelectorAll('.pac-lrow .pac-ltag').length >= 3, null, { timeout: 20000 });
  await f.locator(`.pac-lrow[data-id="${n2.id}"] .pac-ltag:visible`).first().tap();
  await f.waitForFunction((id) => document.querySelector(`.pac-lrow[data-id="${id}"]`).classList.contains('picked'), n2.id, { timeout: 5000 });
  assert.equal(await box(f), '', 'Select mode: the chip tap ticked the row and ran no search');
  await ctx.close();
}

// Per row: the chips seen WHOLE (shown, inside the group's right edge, not cut to an ellipsis), the "+n" count, the
// tags that WOULD fit (a hidden chip measured at its natural width against the group's line) and the centre's clearance.
const seenAndCounted = (f, id) => f.evaluate((i) => { const row = document.querySelector(`.pac-lrow[data-id="${i}"]`), g = row.querySelector('.pac-ltagrow');
  const gr = g.getBoundingClientRect(), rr = row.getBoundingClientRect(), cx = rr.left + rr.width / 2, cy = rr.top + rr.height / 2;
  // Whole = shown, inside the group, and its text no wider than its box (no ellipsis cut): measured with a Range, as
  // WebKit reports no scrollWidth overflow on a clipped <button>.
  const whole = (c) => { const b = c.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(c); const cs = getComputedStyle(c);
    const room = b.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    return b.width > 0 && b.top >= gr.top - 0.5 && b.bottom <= gr.bottom + 0.5 && b.right <= gr.right + 0.5 && rg.getBoundingClientRect().width <= room + 0.5; };
  const chips = [...g.querySelectorAll('.pac-ltag')], seenEls = chips.filter(whole), seen = seenEls.map((c) => c.dataset.tag);
  const fits = chips.filter((c) => { const was = c.style.display; c.style.display = ''; const w = c.getBoundingClientRect().width; c.style.display = was; return w <= gr.width + 0.5; }).length;
  const more = [...row.querySelectorAll('.pac-lmeta .pac-lchip')].map((c) => /^\+(\d+)$/.exec(c.textContent)).find(Boolean);
  const shownNotWhole = chips.filter((c) => c.getBoundingClientRect().width > 0 && !whole(c)).length;
  const gap = Math.min(...seenEls.map((c) => c.getBoundingClientRect()).map((c) => Math.max(c.top - cy, cy - c.bottom, c.left - cx, cx - c.right)));
  return { seen, more: more ? Number(more[1]) : 0, fits, shownNotWhole, gap: Math.round(gap * 10) / 10 }; }, id);

// Tag names of two widths in both scripts: short ones fit three to a line; a long one takes most of a line on a narrow drawer.
const NAMES = { 'en-short': ['hope', 'love', 'grace', 'faith', 'peace'],
  'en-long': ['thanksgiving_journey', 'family_devotion', 'morning_prayer_walk', 'scripture_memory', 'gratitude_list'],
  'zh-short': ['感恩', '盼望', '恩典', '信心', '平安'],
  'zh-long': ['感恩与盼望的旅程', '家庭灵修时间', '清晨祷告散步', '背诵经文计划', '每日感恩清单'] };
// Review 2026-12-15: a tag LONGER than the row's tag line (31 Han characters; the drawer is ~320px at every viewport). The
// baseline wrapped its text inside the chip and showed it whole; nowrap hid it and counted it in "+n". Pin: it shows whole,
// wrapped inside its chip, alone and among short tags; a Latin one too (one word, broken anywhere inside the chip).
const OVERLONG = { zh: '这是一个非常非常长的标签名字它会一直延伸超过任何一行的宽度直到结束', en: 'a_very_long_single_word_tag_that_runs_past_the_end_of_any_row_line' };
const ROWS = Object.values(NAMES).flatMap((names) => [1, 2, 3, 5].map((n) => names.slice(0, n).map((t) => '#' + t).join(' ')))
  .concat([`#${OVERLONG.zh}`, `#感恩 #${OVERLONG.zh} #盼望 #恩典`, `#${OVERLONG.en}`, `#hope #${OVERLONG.en} #love`]);
const TAG_MAX_PER_ROW = 3;   // web/drawer-tags.inline.html: chips on a row before "+n"

async function counted(size, tag) {
  const list = seed(tag, ROWS);
  const ctx = await newContext(size); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  await openList(f, p);
  await f.waitForFunction((n) => document.querySelectorAll('.pac-lrow .pac-ltagrow').length >= n, list.length, { timeout: 20000 });
  await p.waitForTimeout(300);
  if (process.env.PA_SHOT_DIR) {   // looked at by hand: the top rows, then the over-long tags at the end of the list
    await p.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `chips-counted-${tag}.png`) });
    await f.evaluate((i) => document.querySelector(`.pac-lrow[data-id="${i}"]`).scrollIntoView({ block: 'end' }), list[list.length - 1].id);
    await p.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `chips-counted-${tag}-end.png`) });
  }
  for (const n of list) {
    const total = n.text.split(' ').length, r = await seenAndCounted(f, n.id), why = `${JSON.stringify(n.text)} ${JSON.stringify(r)}`;
    assert.equal(r.seen.length + r.more, total, `every tag is seen whole or counted in +n: ${why}`);
    assert.equal(r.shownNotWhole, 0, `no tag is shown clipped: ${why}`);
    // Before the one-line rule (ebd1153) every row showed min(tags, 3) chips. Pin: every rendered tag that fits the row's
    // tag line shows; and the line is wide enough for each generated tag, so that is min(tags, 3) again. On 7163e5c the
    // tags shared one line with the type chip and the time, 0-60px were left, and 14 of these 16 rows showed fewer.
    assert.equal(r.seen.length, r.fits, `every tag that fits the row's line shows: ${why}`);
    assert.equal(r.fits, Math.min(total, TAG_MAX_PER_ROW), `each tag fits the row's tag line, so it shows as many as before (min(tags, ${TAG_MAX_PER_ROW})): ${why}`);
    assert.ok(r.gap >= FINGER_MARGIN, `the row's centre clears its chips by ${FINGER_MARGIN}px: ${why}`);
  }
  await ctx.close();
}

test('iPad 820 touch: a tap in a row\'s middle opens the note; a chip tap searches; in Select mode a chip tap ticks', { skip, timeout: 120000 }, () => run(IPAD, 'ip'));
test('phone 390 touch: the same', { skip, timeout: 120000 }, () => run(PHONE, 'ph'));
test('iPad 820, 1180 landscape, 1920 and phone 390 touch: a row shows every tag (up to 3) whole, a too-long one wrapped in its chip, the rest in +n, none clipped', { skip, timeout: 180000 }, async () => {
  await counted(IPAD, 'ci'); await counted({ viewport: { width: 1180, height: 820 }, hasTouch: true }, 'cl'); await counted(PHONE, 'cp');
  await counted({ viewport: { width: 1920, height: 1080 }, hasTouch: true }, 'cw'); });

test('a full-width tag stays visible while the drawer slides between layout reads', { skip, timeout: 90000 }, async () => {
  const [note] = seed('slide', ['#' + OVERLONG.en, '#hope #love']);
  const ctx = await newContext(IPAD);
  try {
    const p = await ctx.newPage();
    const f = await openJournal(p, { touch: true });
    await allTipsSeen(f);
    // Reproduce the drawer moving between the group's screen rect and the
    // chip's. Use real layout, and restore the transform at the end of the task.
    await f.evaluate(() => {
      const rect = Element.prototype.getBoundingClientRect;
      window.restoreRect = () => { Element.prototype.getBoundingClientRect = rect; };
      Element.prototype.getBoundingClientRect = function () {
        const box = rect.call(this);
        if (this.classList.contains('pac-ltagrow') && box.width) {
          this.style.translate = '4px';
          queueMicrotask(() => this.style.removeProperty('translate'));
        }
        return box;
      };
    });
    await openList(f, p);
    await f.evaluate(() => window.restoreRect());
    const r = await seenAndCounted(f, note.id);
    assert.deepEqual(r.seen, [OVERLONG.en]);
    assert.equal(r.more, 0);
  } finally { await ctx.close(); }
});
