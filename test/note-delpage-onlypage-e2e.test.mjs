// 删除此页 · Delete acts on the page IN VIEW, and a note's only page is never a dead end, by TOUCH at 820 (iPad) and 390
// (phone), in a REAL browser: the owner's Journal (workspace/apps/notes) on a throwaway root (helpers-note-link: never the
// live node), Scroll view on, notes seeded this year.
// Owner iPad 2026-12-13 (v5.68.5): "107 / 111 · 2026", a full page of ink, the trash said "Last page" and deleted nothing.
// Since the year book (2026-12-07) every page written past the last one is its own one-page note, so the trash refused on
// all of them; and in Scroll view a neighbour day's page in the middle of the screen was not the page the trash armed.
// Pins: a past note's only page deletes the NOTE (gone from the index, tombstoned on disk, one page fewer in the column,
// the view rests on its neighbour, a reload keeps it gone); a neighbour day's page in the middle is the page deleted,
// checked by id; today's only page is cleared, not removed; a slow confirm deletes nothing.
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const ink = [{ id: 'k1', t: 'pen', c: '#000', w: 0.006, p: [[0.1, 0.12, 0.6], [0.5, 0.2, 0.6], [0.9, 0.3, 0.6]] }];
const pg = (id, text) => ({ id, strokes: ink.map((s) => ({ ...s, id: id + s.id })), images: [], pageHtml: `<div>${text}</div>` });
// Today's note was made a minute ago, but never before today began: in the first minute after local midnight
// `now - 60 s` is yesterday, and the note the tests call today's was not (nightly review 2026-12-14).
const todayStamp = (now) => Math.max(now - 60000, new Date(now).setHours(0, 0, 0, 0));
// d1 one page, d2 two pages, d3 one page, then today's one-page note (the open note: the book's end).
function notes(tag) {
  const n = (k, created, pages) => ({ id: `${tag}${k}`, created, pages });
  return [n('d1', at(Y, 1, 1, 8), [pg(`${tag}p1`, 'D1')]), n('d2', at(Y, 1, 2, 8), [pg(`${tag}p2a`, 'D2A'), pg(`${tag}p2b`, 'D2B')]),
    n('d3', at(Y, 1, 3, 8), [pg(`${tag}p3`, 'D3')]), n('t', todayStamp(Date.now()), [pg(`${tag}pt`, 'TODAY')])];
}
// Each test has its own ids: the index names only its notes, so nothing a test before cached can stand in for them.
function seed(list) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of list) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: list.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created, preview: '', pc: n.pages.length })) }));
}
const disk = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write: the next poll reads it */ } };
const indexIds = () => { try { return readNoteJson(path.join(notesDir(), 'journal.json')).entries.map((e) => e.id); } catch { return null; /* mid-write */ } };
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true };
const ARM_MS = 3000;   // the pad's confirm window (PANote.DEL_ARM_MS); the test only waits past it
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
const sheets = (f) => f.evaluate(() => document.querySelectorAll('canvas.pans-pg').length);
// A page's picture to the middle of the view, by its key (the day's created ms : page index), as a finger leaves it.
const toMiddle = (f, key) => f.evaluate((k) => { const st = document.querySelector('.pan-stage'), el = document.querySelector(`canvas.pans-pg[data-key="${k}"]`);
  const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, key);
const armed = (f) => f.evaluate(() => document.querySelector('.pan-delpage').classList.contains('pan-delconfirm'));
const flashed = (f, re) => f.waitForFunction((s) => { const e = document.querySelector('.pan-flash.on'); return !!e && new RegExp(s).test(e.textContent); }, re.source, { timeout: 8000 });
// The first tap: the iPad's trash on the toolbar, or the phone's ⋯ row (which stays open and becomes the confirm).
async function firstTap(f, phone) {
  if (!phone) await f.locator('.panf .pan-delpage').tap();
  else if (await f.evaluate(() => !!document.querySelector('.panf-menu.on [data-panf=delpage]'))) await f.locator('.panf-menu [data-panf=delpage]').tap();
  else { await f.locator('.panf-more').tap(); await f.locator('.panf-menu [data-panf=delpage]').tap(); }
  await f.waitForFunction(() => document.querySelector('.pan-delpage').classList.contains('pan-delconfirm'), null, { timeout: 10000 });
}
const secondTap = (f, phone) => f.locator(phone ? '.panf-menu [data-panf=delpage]' : '.panf .pan-delpage').tap();

async function run(size, tag) {
  const list = notes(tag), [d1, d2, d3, t] = list, phone = size === PHONE; seed(list);
  const ctx = await newContext(size); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  let f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
  assert.equal(await f.evaluate(() => curId), t.id, 'the book opens on today\'s note');
  await waitFor(async () => (await sheets(f)) === 5, 'the column holds every page: 1 + 2 + 1 + today 1', { timeoutMs: 15000 });

  // 1. A past day's ONLY page, a neighbour of the open note, in the middle: the first tap opens that day and arms it,
  //    saying the note goes. Left alone, the confirm goes back and nothing is deleted.
  await toMiddle(f, `${d3.created}:0`); await firstTap(f, phone);
  await flashed(f, /只有这一页|has only this page/);
  assert.equal(await f.evaluate(() => curId), d3.id, 'the day in view opened: the trash armed THAT page, not the open note\'s');
  await p.waitForTimeout(ARM_MS + 500);
  assert.equal(await armed(f), false, 'a slow confirm goes back');
  assert.ok(indexIds().includes(d3.id) && disk(d3.id).pages.length === 1, 'nothing deleted');
  // Two taps in time: the note goes, the view rests on its neighbour (the next note in the book), one sheet fewer.
  await firstTap(f, phone); await secondTap(f, phone);
  await waitFor(() => { const ids = indexIds(); return ids && !ids.includes(d3.id); }, 'd3 left the index', { timeoutMs: 10000 });
  await waitFor(() => { const n = disk(d3.id); return n && n.deleted === true; }, 'd3 tombstoned on disk', { timeoutMs: 10000 });
  assert.deepEqual(indexIds().sort(), [d1.id, d2.id, t.id].sort(), 'only d3 is gone');
  await waitFor(async () => (await f.evaluate(() => curId)) === t.id, 'the view rests on the neighbour (today\'s note)', { timeoutMs: 10000 });
  await waitFor(async () => (await sheets(f)) === 4, 'one page fewer in the column', { timeoutMs: 10000 });
  assert.equal(await f.evaluate((c) => document.querySelectorAll(`canvas.pans-pg[data-key^="${c}:"]`).length, d3.created), 0, 'no picture of d3 is left');
  await p.waitForTimeout(800);

  // 2. A neighbour day's page 2 (of two) in the middle: THAT page goes, by id; the open note is untouched.
  await toMiddle(f, `${d2.created}:1`); await firstTap(f, phone);
  await flashed(f, /再点一次删除此页|Tap again to delete this page/);
  await secondTap(f, phone);
  await waitFor(() => { const n = disk(d2.id); return n && n.pages.length === 1; }, 'd2 has one page on disk', { timeoutMs: 10000 });
  assert.deepEqual(disk(d2.id).pages.map((x) => x.id), [`${tag}p2a`], 'the page in view (d2 page 2) is the one deleted');
  assert.equal(disk(t.id).pages[0].strokes.length, 1, 'today\'s note keeps its ink');
  await p.waitForTimeout(ARM_MS);

  // 3. Today's only page: cleared, not removed. The note stays in the index, its one page is empty on disk.
  await waitFor(async () => (await sheets(f)) === 3, 'the column: d1, d2 page 1, today', { timeoutMs: 10000 });
  await toMiddle(f, `${t.created}:0`); await firstTap(f, phone);
  await flashed(f, /这一页不能删除|This page stays/);
  await secondTap(f, phone); await flashed(f, /此页已清空|Page cleared/);
  await waitFor(() => { const n = disk(t.id); return n && n.pages[0].strokes.length === 0 && !/TODAY/.test(n.pages[0].pageHtml || ''); }, 'today\'s page is empty on disk', { timeoutMs: 10000 });
  assert.ok(indexIds().includes(t.id) && disk(t.id).pages.length === 1, 'today\'s note and its one page stay');

  // 4. A reload keeps the deleted note gone.
  await p.reload(); f = await openJournal(p, { touch: true });
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
  await waitFor(async () => (await sheets(f)) === 3, 'after a reload: d1, d2 (one page), today', { timeoutMs: 15000 });
  assert.equal(await f.evaluate((c) => document.querySelectorAll(`canvas.pans-pg[data-key^="${c}:"]`).length, d3.created), 0, 'd3 stays gone');
  await ctx.close();
}

test('iPad 820 touch, Scroll view: the page in view is the one deleted; an only page deletes its note, today\'s is cleared', { skip: skip || tooEarly, timeout: 240000 }, () => run(IPAD, 'ipad'));
test('phone 390 touch, Scroll view: the same through the ⋯ row', { skip: skip || tooEarly, timeout: 240000 }, () => run(PHONE, 'phone'));

// GPT review r1: a scroll between the two taps, a page added on another device, and the blank room below the last page
// each delete NOTHING, and say so.
test('iPad 820 touch: a scroll between the taps, a page added elsewhere, or no page in the middle deletes nothing', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const list = notes('guard'), [, , d3, t] = list; seed(list);
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p, { touch: true }); await allTipsSeen(f);
  await waitFor(async () => (await sheets(f)) === 5, 'the column holds every page', { timeoutMs: 15000 });
  // Armed on d3, then today's page scrolled to the middle before the second tap: refused, d3 stays.
  await toMiddle(f, `${d3.created}:0`); await firstTap(f, false);
  await toMiddle(f, `${t.created}:0`); await p.waitForTimeout(150); await secondTap(f, false);
  await flashed(f, /页面已变|The page changed/);
  await p.waitForTimeout(1500);
  assert.ok(indexIds().includes(d3.id) && disk(d3.id).pages.length === 1, 'a page that left the screen is not deleted');
  // Armed on d3, then another device gives d3 a second page: the node's copy decides, nothing is deleted.
  await p.waitForTimeout(2500);
  await toMiddle(f, `${d3.created}:0`); await firstTap(f, false);
  fs.writeFileSync(path.join(notesDir(), `entry-${d3.id}.json`), JSON.stringify({ pages: [...d3.pages, pg(`guardp3b`, 'ADDED ELSEWHERE')] }));
  await secondTap(f, false);
  await flashed(f, /已在别处改变|changed elsewhere/);
  await p.waitForTimeout(1000);
  assert.ok(indexIds().includes(d3.id), 'still listed');
  assert.deepEqual(disk(d3.id).pages.map((x) => x.id), [`guardp3`, 'guardp3b'], 'both pages kept on disk');
  // The blank room below the last page in the middle: no page is armed.
  await p.waitForTimeout(2500);
  await f.evaluate(() => { const st = document.querySelector('.pan-stage'); st.scrollTop = st.scrollHeight; });
  await f.locator('.panf .pan-delpage').tap();
  await flashed(f, /屏幕中间没有页面|No page in the middle/);
  assert.equal(await armed(f), false, 'nothing armed');
  await ctx.close();
});

// Needs no browser: the fixture's own date rule.
test('the fixture\'s "today" note is dated today at every minute of the day, the first one after midnight included', () => {
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  for (const [h, m, sec] of [[0, 0, 0], [0, 0, 30], [0, 0, 59], [0, 1, 0], [12, 0, 0], [23, 59, 59]]) {
    const now = new Date(Y, 5, 15, h, m, sec).getTime(), t = todayStamp(now);
    assert.ok(sameDay(t, now) && t <= now, `${h}:${m}:${sec} → ${new Date(t).toString()}`);
  }
  assert.equal(sameDay(new Date(Y, 5, 15, 0, 0, 30).getTime() - 60000, new Date(Y, 5, 15, 0, 0, 30).getTime()), false, 'CONTROL (R14): the old rule gave yesterday');
});
