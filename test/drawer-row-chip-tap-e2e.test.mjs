// A tap on a Journal list ROW opens that note, in a REAL browser, by touch: the owner's Journal (workspace/apps/notes)
// on a throwaway root (helpers-note-link: never the live node, generated data only). [webkit-ci]
// Press report 2026-12-14: the row's #tag chips are <button>s, so the touch floor (web/touch-base.css, 44px) made them
// 44px tall; they filled the middle of the row, and a tap there ran a tag search (box '#prayer') instead of opening
// the note; in Select mode it searched instead of ticking. Intended (web/drawer-tags.inline.html, note-features.md B):
// a tap ON a chip searches its tag; the rest of the row is the row's. In Select mode every tap on a row ticks it.
// Pins: the row's middle opens the note; a chip is chip-sized on the row; a tap right on a chip still searches;
// in Select mode a tap on the chip ticks the row. iPad 820 and phone 390.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
// Three typed notes, each with #tags in its text (the node's index reads them; the rows show them as chips).
function seed(tag) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const now = Date.now();
  const list = [1, 2, 3].map((k) => ({ id: `${tag}n${k}`, created: now - k * 3600000,
    pages: [{ id: `${tag}p${k}`, strokes: [], images: [], pageHtml: `<div>#prayer #family #grace</div><div>Note ${k} body</div>` }] }));
  for (const n of list) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: list.map((n) => ({ id: n.id, title: `Note ${n.id}`, created: n.created, updated: n.created, preview: '#prayer #family #grace Note body', pc: 1 })) }));
  return list;
}
const box = (f) => f.evaluate(() => document.querySelector('.pac-q').value);
// The row's middle, as the press check aimed at a row: what is under it, and how tall the row's chips are. And the
// middle of the row's preview line, where a finger aiming at a row's text lands (a point clear of the chips).
const middle = (f, id) => f.evaluate((i) => { const row = document.querySelector(`.pac-lrow[data-id="${i}"]`), r = row.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), pv = (row.querySelector('.pac-lprev') || row.querySelector('.pac-lttl')).getBoundingClientRect();
  const chips = [...row.querySelectorAll('.pac-ltag')].map((c) => c.getBoundingClientRect().height);
  return { onChip: !!(hit && hit.closest('.pac-ltag')), chips, text: { x: pv.left + pv.width / 2 - r.left, y: pv.top + pv.height / 2 - r.top } }; }, id);

async function openList(f, p) {
  if (!(await f.evaluate(() => !!document.querySelector('.pac-drawerhost.on')))) await f.evaluate(() => drawer.open());
  await f.waitForFunction(() => document.querySelectorAll('.pac-lrow .pac-ltag').length >= 3, null, { timeout: 20000 });   // the chips arrive from the node's index
  await p.waitForTimeout(300);
}

async function run(size, tag) {
  const [n1, n2] = seed(tag);
  const ctx = await newContext(size); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  await f.evaluate((id) => openEntry(id), n2.id); await f.waitForFunction((id) => curId === id, n2.id);
  await openList(f, p);
  if (process.env.PA_SHOT_DIR) await p.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `chips-${tag}.png`) });   // looked at by hand: not part of the pass
  // 1. The middle of another note's row opens THAT note; no search starts.
  const m = await middle(f, n1.id);
  assert.equal(m.onChip, false, `the row's middle is the row, not a chip (${JSON.stringify(m)})`);
  assert.ok(m.chips.length && m.chips.every((h) => h < 30), `a row chip is chip-sized, not the 44px button floor (${JSON.stringify(m.chips)})`);
  await f.locator(`.pac-lrow[data-id="${n1.id}"]`).tap({ position: m.text });
  await p.waitForTimeout(1500);
  const after = await f.evaluate(() => ({ open: curId, box: document.querySelector('.pac-q').value }));
  assert.deepEqual(after, { open: n1.id, box: '' }, 'a tap on the row\'s text opens that note and runs no tag search');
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
  await f.locator(`.pac-lrow[data-id="${n1.id}"] .pac-ltag`).first().tap();
  await f.waitForFunction((id) => document.querySelector(`.pac-lrow[data-id="${id}"]`).classList.contains('picked'), n1.id, { timeout: 5000 });
  assert.equal(await box(f), '', 'Select mode: the chip tap ticked the row and ran no search');
  await ctx.close();
}

test('iPad 820 touch: a tap in a row\'s middle opens the note; a chip tap searches; in Select mode a chip tap ticks', { skip, timeout: 120000 }, () => run(IPAD, 'ip'));
test('phone 390 touch: the same', { skip, timeout: 120000 }, () => run(PHONE, 'ph'));
