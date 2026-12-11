// The list and the bare page on a phone · 手机列表与页面 (the Journal strip tests were retired: the floating toolbar, ADR 0053, replaced the strip; note-float-e2e covers it)
//
// Plan journal-iphone step 3 (rule 5 and the minor items). Real web.mjs on a throwaway root, the Journal
// template (it carries the app bar), an iPhone viewport with touch (WebKit in CI's iPhone job via
// PA_E2E_ENGINE) and an iPad viewport as the control: at 820px every control and menu is where it was.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { skip, setup, teardown, newContext, openJournal, port } from './helpers-note-link.mjs';

const serverRoot = () => { const pid = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -Fp | head -1`).toString().trim().slice(1);
  return execSync(`lsof -a -p ${pid} -d cwd -Fn | tail -1`).toString().trim().slice(1); };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const INK = [{ p: [[0.05, 0.05, 0.5], [0.5, 0.06, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' }];
const TAP = 44;
let root;

function seed() {
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now();
  const notes = { inkA: { strokes: INK, pageHtml: '' }, blankB: { strokes: [], pageHtml: '' } };
  for (const [id, pg] of Object.entries(notes)) fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, images: [], ...pg }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: Object.keys(notes).map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
const open = async (page, frame, id) => { await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(600); };
const drawOn = async (frame) => { await frame.evaluate(() => { if (document.querySelector('.pan-editing')) { const m = document.querySelector('.panf-mode') || document.querySelector('.pan-mdraw'); m.click(); } });
  await frame.waitForFunction(() => !document.querySelector('.pan-editing')); };   // the floating bar is in Draw (its rows show whatever pan-off says)
const box = (frame, sel) => frame.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
  return { on: e.classList.contains('on'), l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, pos: cs.position, shown: cs.display !== 'none' && r.width > 0, vw: innerWidth, vh: innerHeight }; }, sel);

// These flows test the list and the page, not first-use tips: the owner has already seen every tip. On the macOS CI
// runner the one-per-open tip (note-book-ribbon) showed late, over the open list, and took the test's tap on a row
// (diag run 48723018993: "pat-tip ... intercepts pointer events" for 30 s). Marked seen once, through the app's own
// prefs (the app frame is sandboxed: no device storage), on an open that has booted the list, so its tips registered too.
async function allTipsSeen() {
  const ctx = await newContext(PHONE); const page = await ctx.newPage(); const frame = await openJournal(page, { touch: true });
  const ids = await frame.evaluate(() => PATips.registered().map((t) => t.id));
  assert.ok(ids.includes('note-book-ribbon'), `the tip that took the tap is among those marked (${ids})`);
  await frame.evaluate((l) => PAAppPrefs.patch({ tipsSeen: l }), ids);
  await frame.evaluate(() => PAAppPrefs.whenIdle());
  await ctx.close();
}
before(async () => { await setup({ slugs: ['notes'], from: path.join('workspace.example', 'apps', 'notes') }); if (!skip) { root = serverRoot(); seed(); await allTipsSeen(); } });
after(teardown);


test('iPhone: opening a note from the list closes the list; the list ⋯ is the bottom sheet and Ask AI closes it', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await frame.waitForFunction(() => (PATips.seen() || []).includes('note-book-ribbon'), null, { timeout: 10000 });   // control: the marking took
  await open(page, frame, 'blankB');
  await frame.evaluate(() => drawer.open());
  await frame.waitForFunction(() => document.querySelector('.pac-drawerhost.on .pac-lrow[data-id="inkA"]'));
  // The list on a phone: tag chips ≥12px, the search box a 44px target.
  const list = await frame.evaluate(() => { const q = document.querySelector('.pac-q'), t = document.createElement('button'); t.className = 'pac-ltag'; t.textContent = '#tag';
    document.querySelector('.pac-lrow').appendChild(t); const fs = parseFloat(getComputedStyle(t).fontSize); t.remove(); return { q: q.getBoundingClientRect().height, chip: fs }; });
  assert.ok(list.q >= TAP, `search box ${list.q}px`); assert.ok(list.chip >= 12, `tag chip ${list.chip}px`);
  await frame.locator('.pac-lrow[data-id="inkA"] .pac-lttl').tap();
  await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'), null, { timeout: 5000 });
  await frame.waitForFunction(() => document.querySelector('.pan-htitle').textContent.includes('inkA'), null, { timeout: 5000 });
  // The list ⋯: a bottom sheet (with Cancel), not a popover pinned to the 44px button.
  await frame.evaluate(() => drawer.open()); await frame.waitForSelector('.pac-drawerhost.on .pac-dmore');
  await frame.locator('.pac-drawerhost.on .pac-dmore').click();
  const m = await box(frame, '.pac-modal .pac-mbox');
  assert.ok(m && m.pos === 'fixed' && Math.abs(m.b - m.vh) < 1 && Math.abs(m.w - m.vw) < 1, `the list ⋯ is the bottom sheet (${m && [m.l, m.r, m.t, m.b]})`);
  assert.ok(await frame.evaluate(() => [...document.querySelectorAll('.pac-modal .pac-mopt')].every((b) => b.getBoundingClientRect().height >= 44)), 'its rows are 44px');
  // Ask AI opening (here the chat's open, the call every Ask AI path makes) closes the sheet.
  await frame.evaluate(() => document.querySelector('.pan-hask').click());
  await frame.waitForFunction(() => !document.querySelector('.pac-modal'), null, { timeout: 5000 });
  await ctx.close();
});

test('iPhone: no empty grey strip above the page once the bar hides; no "Tap to type" in Draw mode', { skip }, async () => {
  const ctx = await newContext(PHONE); const page = await ctx.newPage();
  const frame = await openJournal(page, { touch: true });
  await open(page, frame, 'blankB'); await drawOn(frame);
  const ph = await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-textlayer'), '::before').content);
  assert.ok(ph === 'none' || ph === 'normal' || ph === '', `no placeholder in Draw mode (${ph})`);
  const top0 = await frame.evaluate(() => document.querySelector('.pan-pageInner').getBoundingClientRect().top);
  await frame.evaluate(() => PAAutoHideHost.set(true));   // the Journal's bar hides only when this device ticked 自动隐藏顶栏 (default off)
  await frame.evaluate(() => { PAAppBar.hold(false); PAAppBar.hide(); });
  await frame.waitForFunction(() => document.querySelector('.pan-top').getAttribute('data-paab-hidden') === '1'); await page.waitForTimeout(400);
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-pageInner').getBoundingClientRect().top), top0, 'the text stays put (owner 2026-11-23)');
  // The room above the page is the note's paper, not the grey desk: no empty grey strip.
  const bg = await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(st).backgroundColor; const a = c.fillStyle;
    c.fillStyle = getComputedStyle(document.querySelector('.pan')).getPropertyValue('--pan-paperc').trim(); return [a, c.fillStyle]; });
  assert.equal(bg[0], bg[1], `the strip above the page wears the paper (${bg})`);
  assert.notEqual(bg[0], '#eceded', 'not the grey desk');
  await ctx.close();
});
