// 连续翻页 · Continuous book and 自动隐藏顶栏 · Auto-hide top bar, in a REAL browser (owner spec 2026-12-07).
// The owner's Journal (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node), with
// notes seeded on disk: two days this year (Jan 1 with two pages, Jan 2 with one) and one from last year that
// was edited last. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, drawMode, notesDir, port } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
// The seeded days must be BEFORE today in this year: on Jan 1-2 there is no such day, so the suite says so.
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
const NOTES = [
  { id: 'jan1note', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: [page('p1', 'JAN-ONE-A'), page('p2', 'JAN-ONE-B')] },
  { id: 'jan2note', created: at(Y, 1, 2, 8), updated: at(Y, 1, 2, 9), pages: [page('p3', 'JAN-TWO')] },
  { id: 'oldnote', created: at(Y - 1, 12, 30, 8), updated: Date.now() - 60000, pages: [page('p4', 'LAST-YEAR')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
const index = () => JSON.parse(fs.readFileSync(path.join(notesDir(), 'journal.json'), 'utf8')).entries;

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const pageText = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
const dateLine = (f) => f.evaluate(() => { const d = document.querySelector('.payb-date'); return d && d.classList.contains('on') ? d.textContent : ''; });
const isOn = (f) => f.evaluate(() => document.querySelector('.payb-cb').checked);
const shellPref = (p, k) => p.evaluate((key) => localStorage.getItem(key), k);
async function openMenu(frame) { if (!(await frame.evaluate(() => document.querySelector('.pan-paperpop').classList.contains('on')))) await frame.locator('.pan-hmore').click(); }
async function closeMenu(frame) { if (await frame.evaluate(() => document.querySelector('.pan-paperpop').classList.contains('on'))) await frame.locator('.pan-hmore').click(); }
async function next(frame, want) { await frame.locator('.pan-next').click(); await frame.waitForFunction((w) => document.querySelector('.pan-textlayer').textContent.includes(w), want, { timeout: 10000 }); await frame.page().waitForTimeout(450); }   // the flip animation settles (FLIP_MS + 40): a press mid-flip is ignored, as for a user
async function prev(frame, want) { await frame.locator('.pan-prev').click(); await frame.waitForFunction((w) => document.querySelector('.pan-textlayer').textContent.includes(w), want, { timeout: 10000 }); await frame.page().waitForTimeout(450); }   // the flip animation settles (FLIP_MS + 40): a press mid-flip is ignored, as for a user
// Every tip but `keep` marked seen on the account, so the one under test is the one this open may show.
const onlyTip = (frame, keep) => frame.evaluate((k) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== k) }), keep);

test('book OFF by default: the Journal opens as before, and a note\'s last page is the end', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage(); const frame = await openJournal(p);
  assert.match(await pageText(frame), /LAST-YEAR/, 'OFF: opens the most recently edited note');
  assert.equal(await isOn(frame), false, 'the toggle is off by default');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-next').disabled), true, 'OFF: one-page note, next is disabled');
  assert.equal(await dateLine(frame), '', 'OFF: no date line');
  await ctx.close();
});

test('toggle ON in the ⋯ menu (tip once), opens at the end, flips across a day boundary, blank today page saved only after ink', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  let ctx = await newContext(); let p = await ctx.newPage(); let frame = await openJournal(p);
  await onlyTip(frame, 'journal-year-book'); await ctx.close();
  ctx = await newContext(); p = await ctx.newPage(); frame = await openJournal(p);
  await openMenu(frame);
  await frame.waitForFunction(() => window.PATips.current() === 'journal-year-book', null, { timeout: 8000 });
  const tip = await frame.evaluate(() => document.querySelector('.pat-tip').textContent);
  assert.match(tip, /^新功能/, 'the tip is 中文 first');
  const row = await frame.evaluate(() => { const r = document.querySelector('.payb-row').getBoundingClientRect(); return { h: r.height, fs: parseFloat(getComputedStyle(document.querySelector('.payb-row')).fontSize) }; });
  assert.ok(row.h >= 44 && row.fs >= 16, `the row is a 44px tap with 16px text (${row.h}px, ${row.fs}px)`);
  // Owner iPad v5.48.1: the row sat centered and its tip landed under the Transcript row. It must line up with
  // Transcript (same left edge, same icon column) and its tip must touch the row itself.
  const lay = await frame.evaluate(() => {
    const R = (s) => document.querySelector(s).getBoundingClientRect();
    const row = R('.payb-row'), tr = R('.pan-pgtext'), cb = R('.payb-cb'), ic = document.querySelector('.pan-pgtext .pan-i').getBoundingClientRect(), tip = R('.pat-tip');
    // gap: below/above the row, or beside it while level with it (the larger axis gap; 0..12 px = touching the row)
    const level = tip.top < row.bottom && row.top < tip.bottom;
    return { rowL: row.left, trL: tr.left, cbL: cb.left, icL: ic.left, gap: level ? Math.max(tip.left - row.right, row.left - tip.right) : Math.max(tip.top - row.bottom, row.top - tip.bottom) };
  });
  assert.ok(Math.abs(lay.rowL - lay.trL) <= 2 && Math.abs(lay.cbL - lay.icL) <= 2, `the row left-aligns with Transcript (${JSON.stringify(lay)})`);
  assert.ok(lay.gap >= 0 && lay.gap <= 12, `the tip sits next to the Continuous book row (${JSON.stringify(lay)})`);
  await frame.locator('.pat-x').click();
  await openMenu(frame);   // the ✕ press was outside the menu, which closes it
  // Precondition for the swipe link: "Disable swipe to flip page" ticked, and stored by the shell.
  await frame.evaluate(() => { const nf = document.querySelector('.pan-noflipcb'); nf.checked = true; nf.dispatchEvent(new Event('change')); });
  await waitFor(async () => (await shellPref(p, 'pa_noflip')) === '1', 'precondition: Disable swipe stored ticked');
  await frame.locator('.payb-row').click();
  await waitFor(async () => (await shellPref(p, 'pa_yearbook')) === '1', 'the shell stored the device pref');
  // Owner 2026-12-07: a book is read by swiping, so ON unticks "Disable swipe to flip page", and the shell stores it.
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-noflipcb').checked), false, 'book ON unticks Disable swipe');
  await waitFor(async () => (await shellPref(p, 'pa_noflip')) === '0', 'the shell stored swipe-to-flip ON');
  await closeMenu(frame);
  await frame.evaluate(() => PAAppPrefs.whenIdle()); await ctx.close();

  // A new open: ON, at the end of this year's book (Jan 2's note), with its date line; the tip does not come back.
  ctx = await newContext(); p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* app frame: no storage */ } });
  frame = await openJournal(p);
  assert.match(await pageText(frame), /JAN-TWO/, 'ON: opens on the last written page of this year');
  assert.match(await dateLine(frame), new RegExp(`^${Y}-01-02 `), 'the date line names the page\'s day');
  await openMenu(frame); await p.waitForTimeout(600);
  assert.notEqual(await frame.evaluate(() => window.PATips.current()), 'journal-year-book', 'the tip is shown once');
  assert.equal(await isOn(frame), true); await closeMenu(frame);

  // Back across the day boundary lands on Jan 1's LAST page, then its first; forward again returns.
  // The cross-date move ANIMATES like an in-note flip: the outgoing overlay is up and the page slides (owner 2026-12-07).
  await frame.evaluate(() => { window.__turn = []; const pi = document.querySelector('.pan-pageInner'), fl = document.querySelector('.pan-flip');
    // Read after the synchronous turn set-up: the overlay is up and sliding off, the page carries the transition.
    new MutationObserver(() => { if (fl.style.display === 'block' && /translateX\((?!0)/.test(fl.style.transform) && /transform/.test(pi.style.transition)) window.__turn.push(fl.style.transform); })
      .observe(fl, { attributes: true, attributeFilter: ['style'] }); });
  await prev(frame, 'JAN-ONE-B');
  assert.ok(await frame.evaluate(() => window.__turn.length > 0), 'the cross-date move ran the page-turn slide');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-flip').style.display), 'none', 'and it settled');
  assert.match(await dateLine(frame), new RegExp(`^${Y}-01-01 `));
  await prev(frame, 'JAN-ONE-A');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-prev').disabled), true, 'Jan 1\'s first page is the start of the book');
  await next(frame, 'JAN-ONE-B'); await next(frame, 'JAN-TWO');

  // A finger swipe LEFT (swipe-to-flip on) past Jan 2's last page: today's blank page.
  const before = index().length;
  await frame.evaluate(() => window.postMessage({ pa: 'prefs', noFlip: false }, '*'));
  await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 31, isPrimary: true, clientX: x, clientY: y });
    c.dispatchEvent(ev('pointerdown', r.left + r.width * 0.8)); for (const f of [0.7, 0.55, 0.4]) c.dispatchEvent(ev('pointermove', r.left + r.width * f)); c.dispatchEvent(ev('pointerup', r.left + r.width * 0.3)); });
  await frame.waitForFunction(() => !document.querySelector('.pan-textlayer').textContent.trim(), null, { timeout: 10000 });
  const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  assert.match(await dateLine(frame), new RegExp(`^${ymd} `), 'the blank page is dated today');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-next').disabled), true, 'nothing past the blank page');
  await p.waitForTimeout(1500);
  assert.equal(index().length, before, 'the blank page is NOT saved without ink');
  await frame.locator('.pan-add').click(); await p.waitForTimeout(1500);   // an added page alone is not writing (GPT review r1)
  assert.equal(index().length, before, 'Add page on the blank page does not save it');

  // One Pencil stroke: now it is a note, created today.
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());   // a mouse device opens in Select
  await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 3;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 41, isPrimary: true, clientX: x, clientY: y, pressure: 0.6 });
    c.dispatchEvent(ev('pointerdown', r.left + 60)); for (const dx of [80, 120, 160]) c.dispatchEvent(ev('pointermove', r.left + dx)); c.dispatchEvent(ev('pointerup', r.left + 160)); });
  await waitFor(() => { try { return index().length === before + 1; } catch { return false; /* mid-write */ } }, 'the inked page is saved as a note', { timeoutMs: 10000 });
  const made = index().find((e) => !NOTES.some((n) => n.id === e.id));
  assert.equal(new Date(made.created).toDateString(), today.toDateString(), 'the new note is dated today');
  // Back one: Jan 2. Forward: the inked page (now a real note), and past it another blank page for today.
  await frame.locator('.pan-prev').click(); await p.waitForTimeout(450);   // the inked note's first page (the stroke went on the added page 2)
  await prev(frame, 'JAN-TWO');
  await frame.locator('.pan-next').click();
  await p.waitForTimeout(500);
  assert.match(await dateLine(frame), new RegExp(`^${ymd} `));
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-next').disabled), false, 'past today\'s page: another blank page');

  // Toggle OFF: as before, no date line, a one-page note's next is disabled again.
  await openMenu(frame); await frame.locator('.payb-row').click(); await closeMenu(frame);
  await waitFor(async () => (await shellPref(p, 'pa_yearbook')) === '0', 'OFF stored');
  assert.equal(await dateLine(frame), '');
  await frame.locator('.pan-next').click(); await p.waitForTimeout(450);   // to the note's own last page (page 2 of 2)
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-next').disabled), true, 'OFF: a note\'s last page is the end again');
  await ctx.close();
});

test('自动隐藏顶栏 · Auto-hide top bar: off by default (the bar stays), ticked in ⚙ Settings it hides', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage(); const frame = await openJournal(p);
  await frame.waitForFunction(() => !!(window.PAAppBar && PAAppBar.state().mounted));
  await frame.evaluate(() => PAAppBar.hold(false));
  await frame.evaluate(() => PAAppBar.hide());
  assert.equal(await frame.evaluate(() => PAAppBar.state().hidden), false, 'OFF: an idle / swipe hide leaves the bar shown');
  await frame.evaluate(() => document.querySelectorAll('.pat-tip').forEach((t) => t.remove()));
  await frame.locator('.pag-gear').click();
  const cb = frame.locator('.pag-dev-autoHideBar');
  assert.equal(await cb.isChecked(), false, 'the checkbox is off by default');
  await cb.click();
  await waitFor(async () => (await shellPref(p, 'pa_autohidebar')) === '1', 'the shell stored the device pref');
  await frame.evaluate(() => document.querySelector('.pag-ov.on .pag-x, .pag-ov.on [data-close]')?.click());
  await frame.evaluate(() => { document.querySelector('.pag-ov').classList.remove('on'); });
  await frame.evaluate(() => PAAppBar.hide());
  assert.equal(await frame.evaluate(() => PAAppBar.state().hidden), true, 'ON: the bar hides as it did before');
  await ctx.close();
});
