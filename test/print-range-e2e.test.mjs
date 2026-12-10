// 按日期打印 · Print a date range from the Journal (owner 2026-12-08), in a REAL browser: the real web.mjs on a throwaway
// root (never the live node), the shell, the shipped Journal (workspace/apps/notes) and SYNTHETIC notes only.
// Pins: ⋯ → 打印 · Print opens the sheet (From / To = today, quick picks); Print prints every page of every note created
// in the range, oldest first, as ONE job (the PDF has one sheet per page, Chromium only: page.pdf); notes outside the
// range are left out; "print ink only" puts the pages on white; an empty range says so and prints nothing; the sheet's
// one-time tip is 中文 first; at 390 px every control of the sheet is inside the screen and at least 44 px.
// PA_E2E_ENGINE=webkit runs the sheet checks in iPad Safari's engine (the PDF count is skipped there).
// PA_SHOTS=<dir> saves the sheet at 390 / 820 / 1280 / 1920.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SHOTS = process.env.PA_SHOTS || '';
const DAY = 86400000;
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const midnight = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
// A page with one fat mark of `c` near its top-left: the colour says which note a printed sheet came from.
const pg = (id, c) => ({ id, strokes: [{ c, w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] }], pageHtml: '', images: [] });
const TINT = '#f3e2b0';   // the notes' own paper: "print ink only" must put the sheets on white instead
const NOTES = [
  { id: 'late', created: midnight + 5 * 3600000, pages: [pg('l1', '#0000d0')] },                       // today, later: blue
  { id: 'early', created: midnight + 60000, pages: [pg('e1', '#d00000'), pg('e2', '#d00000')] },       // today, first: red x2
  { id: 'old', created: midnight - 400 * DAY, pages: [pg('o1', '#00a000')] },                          // over a year ago: green
];
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ v: 2, id: n.id, template: 'plain', bgColor: TINT, pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created })) }));
});
after(teardown);

const noTips = (f, keep) => f.evaluate((k) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== k) }), keep || '');
async function openSheet(frame) {
  await frame.locator('.panf-more').click();
  await frame.locator('.panf-menu [data-panf=print]').click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
}
// The shell's window.print is stubbed (a test must not open a real dialog). Its confirm sheet (a print that took
// longer than a fresh tap) is answered the way a user does: one tap on its Print.
async function stubPrint(page) { await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; }); }
async function confirmShell(page) {
  await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await page.evaluate(() => window.__printed === 0)) await page.locator('#acOk').click();
  await page.waitForFunction(() => window.__printed > 0 && document.documentElement.classList.contains('pa-printing'), null, { timeout: 10000 });
}
// Per printed sheet: its dominant mark colour ('none' when it has no mark at all: a blank sheet used to tie at 0 and
// read as red) and the colour of its paper (a corner pixel). blank=true reads a white sheet instead, as the control.
const sheets = (page, blank) => page.evaluate((blank) => (blank ? [{ naturalWidth: 400, naturalHeight: 520 }] : [...document.querySelectorAll('#printRoot img')]).map((im) => {
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const g = c.getContext('2d'); if (blank) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); } else g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
  const n = { r: 0, g: 0, b: 0 };
  for (let o = 0; o < d.length; o += 4 * 13) { const [r, gg, b] = [d[o], d[o + 1], d[o + 2]];
    if (r > 150 && gg < 80 && b < 80) n.r++; else if (b > 150 && r < 80 && gg < 80) n.b++; else if (gg > 120 && r < 80 && b < 80) n.g++; }
  const k = Math.round(c.width * 0.98) * 4 + Math.round(c.height * 0.5) * c.width * 4;
  const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return { mark: top[1] > 0 ? top[0] : 'none', paper: [d[k], d[k + 1], d[k + 2]] };
}), !!blank);

test('⋯ → Print: today prints every page of today\'s notes, oldest first, on white; the old note is left out', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1280, height: 850 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame); await stubPrint(p);
  await openSheet(frame);
  const st = await frame.evaluate(() => ({ from: document.querySelector('.paprr-from').value, to: document.querySelector('.paprr-to').value,
    head: document.querySelector('.paprr h3').textContent, quick: [...document.querySelectorAll('.paprr [data-q]')].map((b) => b.textContent) }));
  assert.equal(st.from, ymd(Date.now()), 'From defaults to today'); assert.equal(st.to, ymd(Date.now()), 'To defaults to today');
  assert.match(st.head, /^打印/, 'the sheet is 中文 first');
  assert.deepEqual(st.quick, ['这篇笔记', '今天', '本周', '本月'], 'the quick picks (a 中文 device shows its one language, ADR 0048)');
  await frame.locator('.paprr [data-q=today]').click();   // an open note defaults to "This note" (only that note, aabd6d01); Today prints the day
  await frame.locator('.paprr-go').click();
  await confirmShell(p);
  const out = await sheets(p);
  assert.deepEqual((await sheets(p, true)).map((s) => s.mark), ['none'], 'control: a sheet with no ink is not counted as any note\'s');
  assert.deepEqual(out.map((s) => s.mark), ['r', 'r', 'b'], `every page of both of today's notes, the earlier note first (${JSON.stringify(out)})`);
  for (const s of out) assert.ok(s.paper.every((v) => v > 245), `print ink only: white paper, not the note's tint (${s.paper})`);
  assert.equal(await frame.evaluate(() => document.querySelector('dialog.paprr').open), false, 'the sheet closes once the print is handed off');
  if (ENGINE === 'chromium') {
    await p.emulateMedia({ media: 'print' });
    const pdf = await p.pdf({ format: 'Letter' });
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 3, 'the PDF has one sheet per page: 3');
  }
  await ctx.close();
});

test('a range with no pages says so and prints nothing; the quick picks; a wide range reaches the old note', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1280, height: 850 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame); await stubPrint(p);
  await openSheet(frame);
  await frame.locator('.paprr-from').fill('2001-01-01'); await frame.locator('.paprr-to').fill('2001-01-31');
  await frame.waitForFunction(() => document.querySelector('.paprr-msg').textContent.length > 0);
  assert.equal(await frame.locator('.paprr-go').isDisabled(), true, 'an empty range disables Print rather than letting it do nothing');
  assert.match(await frame.locator('.paprr-msg').textContent(), /^这段日期里没有页面( · No pages in this date range)?$/);
  assert.equal(await frame.evaluate(() => document.querySelector('dialog.paprr').open), true, 'the sheet stays open to pick again');
  assert.equal(await p.evaluate(() => window.__printed), 0, 'nothing printed');
  await frame.locator('.paprr [data-q=month]').click();
  const m = await frame.evaluate(() => [document.querySelector('.paprr-from').value, document.querySelector('.paprr-to').value]);
  assert.equal(m[0], ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), 'This month starts on the 1st');
  assert.equal(await frame.locator('.paprr-msg').textContent(), '', 'a new pick clears the message');
  await frame.locator('.paprr-from').fill(ymd(midnight - 500 * DAY)); await frame.locator('.paprr-to').fill(ymd(Date.now()));
  await frame.locator('.paprr-go').click();
  await confirmShell(p);
  assert.deepEqual((await sheets(p)).map((s) => s.mark), ['g', 'r', 'r', 'b'], 'the old note first, then today\'s');
  await ctx.close();
});

test('the sheet\'s one-time tip (中文 first), and the sheet fits a phone and a desktop', { skip, timeout: 120000 }, async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 850 }, { width: 1920, height: 1080 }]) {
    const c0 = await newContext({ viewport: vp }); await noTips(await openJournal(await c0.newPage()), 'print-range-sheet'); await c0.close();   // only this tip unseen, from a fresh open
    const ctx = await newContext({ viewport: vp }); const p = await ctx.newPage();
    const frame = await openJournal(p);
    await openSheet(frame);
    await frame.waitForFunction(() => window.PATips.current() === 'print-range-sheet', null, { timeout: 8000 });
    const tip = await frame.evaluate(() => document.querySelector('.pat-tip').textContent);
    assert.match(tip, /^新功能：选一段日期/, `${vp.width}: the tip is 中文 first`);
    await p.waitForTimeout(400);   // the tip's fade-in
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `sheet-${ENGINE}-${vp.width}.png`) });
    const fit = await frame.evaluate(() => [...document.querySelectorAll('dialog.paprr button, dialog.paprr input, .pat-tip')].map((e) => {
      const r = e.getBoundingClientRect(); return { n: e.className || e.tagName, w: r.width, h: r.height, out: r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight,
        cut: e.scrollWidth > e.clientWidth + 1 && e.tagName === 'BUTTON' }; }));
    assert.deepEqual(fit.filter((x) => x.out).map((x) => x.n), [], `${vp.width}: everything inside the screen`);
    assert.deepEqual(fit.filter((x) => x.n !== 'pat-tip' && (x.w < 44 || x.h < 44)).map((x) => x.n), [], `${vp.width}: 44 px targets`);
    assert.deepEqual(fit.filter((x) => x.cut).map((x) => x.n), [], `${vp.width}: no clipped button text`);
    await frame.locator('.pat-x').click();
    await frame.locator('.paprr-cancel').click();
    assert.equal(await frame.evaluate(() => document.querySelector('dialog.paprr').open), false, 'Cancel closes it');
    await ctx.close();
  }
});
