// ← 返回总结 · Back to summary, in a REAL browser: the owner's Journal (workspace/apps/notes) on a throwaway root
// (helpers-note-link: never the live node, generated data only). [webkit-ci]
// Press report 2026-12-14: a summary note opened from the list (or after a reload) showed no pill after a tap on its
// [n] link, so there was no way back. The pill's target came only from noteSaved() earlier in the same page session;
// a tap inside PANote's own text layer passes no bubble, and the note on screen (the summary itself) was never asked.
// Pins: list → summary note → tap [1] → the cited note opens on its page AND the pill shows (one language on the
// device: 中文 or English); the pill returns to the summary and goes away. iPad 820 and phone 390, by touch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
const pg = (id, html) => ({ id, strokes: [], images: [], pageHtml: html });
// A three-page note and a saved summary citing its page 3 as [1]. Ids per test: nothing cached stands in.
function seed(tag) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const now = Date.now();
  const b = { id: `${tag}b`, created: now - 86400000, pages: [pg(`${tag}b1`, '<div>ONE</div>'), pg(`${tag}b2`, '<div>TWO</div>'), pg(`${tag}b3`, '<div>THREE</div>')] };
  const s = { id: `${tag}s`, created: now - 3600000, pages: [pg(`${tag}s1`, `<div>Roof call <a href="?note=${tag}b&amp;page=2">[1] Roof</a></div>`)] };
  for (const n of [b, s]) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [
    { id: s.id, title: 'Summary', created: s.created, updated: s.created, preview: 'Roof call', pc: 1, summary: '2026-12' },
    { id: b.id, title: 'Roof', created: b.created, updated: b.created, preview: 'ONE', pc: 3 }] }));
  return { b, s };
}
const pillShown = (f) => f.evaluate(() => { const p = document.querySelector('.psr-back'); if (!p || !p.classList.contains('show')) return null;
  const r = p.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { text: p.textContent, inView: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, onTop: top === p }; });

// The pill in the device's ONE language (web/lang.js). Exact per device: a pattern that took either side, or both, could
// not tell an English device shown 中文 from a right one (nightly review 2026-12-15).
const PILL = { zh: '← 返回总结', en: '← Back to summary' };
async function run(size, tag, lang = 'zh') {
  const { b, s } = seed(tag);
  const ctx = await newContext(size); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  // The summary note, opened from the list the way the user does (a fresh page session: nothing was saved here).
  await f.evaluate(() => drawer.open());
  await f.locator(`.pac-lrow[data-id="${s.id}"] .pac-lttl`).tap();
  await f.waitForFunction((id) => curId === id && !!document.querySelector('.pan-textlayer a[href^="?note="]'), s.id, { timeout: 15000 });
  if (await f.evaluate(() => !!document.querySelector('.pac-drawerhost.on'))) { await f.evaluate(() => drawer.close()); await p.waitForTimeout(400); }
  // A finger on the link: the text layer lets ink through (pointer-events:none), so the pad matches the tap to the link's box.
  await f.waitForFunction(() => { const a = document.querySelector('.pan-textlayer a[href^="?note="]'); return !!a && a.getClientRects().length > 0; }, null, { timeout: 10000 });
  // Polled: WebKit's boundingBox() came back null for a moment on a 390 phone (4 of 15 runs at ed02e8b, 2 of 15 at cbacaab,
  // mini 2026-12-15) while the page itself showed the link connected, visible, with its rect; 600 ms later the same box.
  const bb = await waitFor(() => f.locator('.pan-textlayer a[href^="?note="]').boundingBox(), 'the [1] link to have a box', { timeoutMs: 5000 });
  await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await f.waitForFunction((id) => curId === id, b.id, { timeout: 15000 });
  await f.waitForFunction(() => /3 \/ 3/.test(document.querySelector('.pan-lbl').textContent), null, { timeout: 10000 });
  const pill = await pillShown(f);
  assert.ok(pill, 'the Back to summary pill shows after a tap on a summary\'s [n] link');
  assert.equal(pill.text, PILL[lang], `the pill names where it goes, in this device's language only (${JSON.stringify(pill)})`);
  assert.ok(pill.inView && pill.onTop, `the pill is on screen and nothing covers it (the bar's pull handle did on a phone): ${JSON.stringify(pill)}`);
  if (process.env.PA_SHOT_DIR) await p.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `pill-${tag}.png`) });   // looked at by hand: not part of the pass
  await f.locator('.psr-back').tap();
  await f.waitForFunction((id) => curId === id, s.id, { timeout: 15000 });
  assert.equal(await pillShown(f), null, 'the pill goes once it has taken the user back');
  await ctx.close();
}

test('iPad 820 touch: list → summary note → tap [1] → the cited page opens and the pill takes the user back', { skip, timeout: 120000 }, () => run(IPAD, 'ip'));
test('phone 390 touch: the same', { skip, timeout: 120000 }, () => run(PHONE, 'ph'));
test('iPad 820 touch, an English device: the pill reads in English', { skip, timeout: 120000 }, () => run({ ...IPAD, locale: 'en-US' }, 'en', 'en'));
