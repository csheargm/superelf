// The phone toolbar stays ONE row while something is copied · 手机工具栏复制后仍是一行 (press audit 2026-12-14).
// On a 390x844 phone the Draw bar holds eight 44 px buttons; a Copy showed Paste as a ninth, the bar grew from 362x54
// to 374x98 and ⋯ wrapped onto a second row. A phone now keeps Paste in ⋯ (like Select and the Scroll switch, which
// wait there for the same reason), and the ⋯ Paste row pastes. CONTROL (R14): something really is on the clipboard
// (the bar's Paste is armed, .pan-has). The same ninth button: the Bible note's 📖 wrapped its bar at 390 on EVERY open;
// it waits in ⋯ on a phone too, and its row opens the passage picker. Real shell, owner Journal and the shipped Bible
// on a throwaway root.
// PA_E2E_ENGINE=webkit runs it in WebKit. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, notesDir, port } from './helpers-note-link.mjs';
import { ROOT } from './helpers-app.mjs';

const PHONE = { width: 390, height: 844 };
const ROW_PX = 4;   // buttons on one row share their top within a few px (sub-pixel layout)
// Left on the page: a phone shows the page wider than the screen (measured 700 px at 390), so the right half is off screen.
const line = (y) => ({ t: 'pen', c: '#000000', w: 0.006, p: [[0.1, y, 0.5], [0.2, y + 0.01, 0.5], [0.3, y, 0.5]] });
before(async () => {
  await setup({ slugs: ['notes'], from: path.join('workspace', 'apps', 'notes') });   // the owner's Journal: the floating toolbar
  if (skip) return;
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  fs.writeFileSync(path.join(d, 'entry-prow.json'), JSON.stringify({ v: 2, id: 'prow', created: t, updated: t, template: 'plain',
    pages: [{ id: 'pprow', created: t, updated: t, strokes: [line(0.3)], pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'prow', title: 'prow', created: t, updated: t, preview: '' }] }));
  const root = path.resolve(notesDir(), '..', '..', '..');   // this suite's throwaway root (helpers-note-link keeps it private)
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  fs.cpSync(path.join(ROOT, 'shared-apps', 'bible'), path.join(root, 'workspace', 'apps', 'bible'), { recursive: true });   // as shipped
});
after(teardown);

// The bar's visible buttons: how many rows they make, and the bar's own box.
const bar = (f) => f.evaluate(() => {
  const el = document.querySelector('.panf'), r = el.getBoundingClientRect();
  const tops = [...el.querySelectorAll('button')].filter((b) => b.getClientRects().length && getComputedStyle(b).display !== 'none').map((b) => Math.round(b.getBoundingClientRect().top));
  return { w: r.width, h: r.height, right: r.right, n: tops.length, tops };
});
const oneRow = (b, what) => { assert.ok(Math.max(...b.tops) - Math.min(...b.tops) <= ROW_PX, `${what}: the bar is one row (${b.n} buttons, tops ${b.tops})`);
  assert.ok(b.right <= PHONE.width, `${what}: inside the screen (${b.right})`); };
const shot = (page, name) => (process.env.PA_SHOTS ? page.screenshot({ path: path.join(process.env.PA_SHOTS, name + '.png') }) : null);   // evidence, on request only
const key = (f, k) => f.evaluate((k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, cancelable: true })), k);
async function toPx(page, frame, x, y) {
  const fr = await page.locator('#fr').boundingBox();
  const r = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; });
  return { x: fr.x + r.l + x * r.w, y: fr.y + r.t + y * r.w };
}

test('390x844: a Copy keeps the Draw bar one row; ⋯ → Paste pastes', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: PHONE }); const page = await ctx.newPage(); const frame = await openJournal(page);
  await frame.evaluate(() => { PATips.dismiss(); return PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }); });
  await frame.evaluate(() => openEntry('prow'));
  await frame.waitForFunction(() => pad.inkBoxes().strokes.length === 1, null, { timeout: 8000 });
  await putListAway(page, frame, false);
  oneRow(await bar(frame), 'before the copy');
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=select]').click());   // on a phone Select is a ⋯ row; it presses this
  const a = await toPx(page, frame, 0.05, 0.28), b = await toPx(page, frame, 0.4, 0.33);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
  assert.ok(await frame.evaluate(() => pad.inkBoxes().sel), 'the line is selected');
  await key(frame, 'c');
  await frame.waitForFunction(() => document.querySelector('.panf .pan-pastebtn.pan-has'), null, { timeout: 3000 });   // CONTROL: copied
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // back to Pen, as in the report
  await frame.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));   // the bar re-centred
  oneRow(await bar(frame), 'with Paste armed');
  // Paste is still one tap away: the ⋯ row.
  await frame.locator('.panf-more').click();
  const row = frame.locator('.panf-menu [data-panf=paste]');
  await row.waitFor({ state: 'visible', timeout: 3000 });
  assert.match(await row.textContent(), /粘贴|Paste/, 'the row is labelled Paste');
  await shot(page, 'phone-journal-menu-paste');
  await row.click();
  await frame.waitForFunction(() => pad.inkBoxes().strokes.length === 2, null, { timeout: 4000 }).catch(() => { /* asserted next */ });
  assert.equal(await frame.evaluate(() => pad.inkBoxes().strokes.length), 2, '⋯ → Paste pasted');
  await ctx.close();
});

test('390x844: the Bible note bar is one row; ⋯ → 📖 opens the passage picker', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: PHONE, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp('owner', 'bible', 'bible'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/bible/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
  await frame.evaluate(() => { PATips.dismiss(); return PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }); });
  await frame.evaluate(() => document.querySelector('#verses .verse[data-n="3"]').click());
  await frame.evaluate(() => document.querySelector('#top-note').click());
  await frame.locator('.panf').waitFor({ state: 'visible' });   // a phone opens the note full screen, with the Journal's panel
  await frame.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  assert.ok(await frame.evaluate(() => !!document.querySelector('.panf .panf-app')), 'CONTROL: the 📖 app tool is in the bar');
  const m = await frame.evaluate(() => document.querySelector('.panf').dataset.mode);
  oneRow(await bar(frame), `Bible note, ${m}`);
  await frame.evaluate(() => document.querySelector('.panf-mode').click());
  await frame.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  oneRow(await bar(frame), 'Bible note, the other mode');
  await frame.locator('.panf-more').click();
  const row = frame.locator('.panf-menu [data-panf^="app-"]');
  await row.waitFor({ state: 'visible', timeout: 3000 });
  assert.match(await row.textContent(), /📖/, 'the row shows the app tool');
  await shot(page, 'phone-bible-menu-book');
  assert.ok((await row.textContent()).replace('📖', '').trim().length > 0, 'and its label');
  await row.click();
  await frame.waitForFunction(() => { const p = document.querySelector('.pbp-sheet'); return !!p && p.getClientRects().length > 0; }, null, { timeout: 4000 });
  await ctx.close();
});
