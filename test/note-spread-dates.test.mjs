// 双页日期 · The date label on BOTH pages of the landscape spread (owner 2026-12-18: "I prefer the date label always show
// regardless"; "on the right page, date label should be shown on the top right side"). Since continuous pages (docs/adr/0066)
// the two pages of a spread may belong to different days, so each page shows ITS day's date: the left page's at its top-left,
// the right page's at its top-right. The rule, run from the real files: web/note-spread-side.inline.html (datesOf: which day
// each side shows) and web/note-yearbook.inline.html (dayDate: that day's date line, the ONE label format).
// The real flow, both engines: test/note-spread-dates-e2e.test.mjs.
// INVARIANTS: every painted page of the spread names a day (this day for its own pages and the sheet on its paper, the next
// day, the day before); plain paper (no page there) names none; the live side is always this day; the date line of a day is
// PAYearBook.dateLine of its created time, today's for today's blank page, '' for no such day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SIDE = read('web/note-spread-side.inline.html'), YB = read('web/note-yearbook.inline.html');
const win = {}; vm.runInNewContext(SIDE.match(/<script id="pnss-script">([\s\S]*?)<\/script>/)[1], { window: win });
vm.runInNewContext(YB.match(/<script id="payb-script">([\s\S]*?)<\/script>/)[1], { window: win, document: {}, Date });
const S = win.PANoteSpreadSide, YBK = win.PAYearBook;

test('datesOf: for the left and right side, the day each shows, as a step from the open day (null: nothing painted)', () => {
  const T = [
    [0, 'page', [0, 0], 'live left, this day\'s next page on the right'],
    [1, 'page', [0, 0], 'live right, this day\'s page on the left'],
    [0, 'sheet', [0, 0], 'the empty sheet on this note\'s paper is this day\'s'],
    [0, 'day', [0, 1], 'the next day\'s first page on the right'],
    [1, 'prev', [-1, 0], 'the day before\'s last page on the left (a day that starts on the right)'],
    [1, '', [null, 0], 'plain paper on the left (the day before not read yet): no label there'],
    [0, '', [0, null], 'plain paper on the right'],
  ];
  for (const [live, kind, want, what] of T) assert.deepEqual([...S.datesOf(live, kind)], want, what);
  for (const live of [0, 1]) for (const kind of ['page', 'sheet', 'day', 'prev', '']) assert.equal(S.datesOf(live, kind)[live], 0, 'the live side is always this day');
});

test('PAYearBook.dayDate: this day, the next, the day before, today\'s blank page; the ONE format (dateLine)', () => {
  const Y = 2026, t = (m, d) => new Date(Y, m, d, 9).getTime(), now = t(11, 18);
  const E = [{ id: 'a', created: t(0, 1) }, { id: 'b', created: t(0, 2) }, { id: 'c', created: t(0, 3) }];
  assert.equal(YBK.dayDate(E, 'b', 0, now, t(0, 2)), YBK.dateLine(t(0, 2)), 'this day: its own created time');
  assert.equal(YBK.dayDate(E, 'b', 1, now, t(0, 2)), YBK.dateLine(t(0, 3)), 'the next day');
  assert.equal(YBK.dayDate(E, 'b', -1, now, t(0, 2)), YBK.dateLine(t(0, 1)), 'the day before');
  assert.equal(YBK.dayDate(E, 'c', 1, now, t(0, 3)), YBK.dateLine(now), 'past the year\'s last day: today\'s blank page, today');
  assert.equal(YBK.dayDate(E, 'a', -1, now, t(0, 1)), '', 'before the year\'s first day: none');
  assert.equal(YBK.dayDate(E, null, 0, now, now), YBK.dateLine(now), 'today\'s blank page itself');
  assert.match(YBK.dayDate(E, 'b', 0, now, t(0, 2)), /^周五 2026-01-02 · Fri · 2026-01-02$/, 'the label\'s format, both language sides whole');
});

test('wiring: one label style, the right page\'s at its top RIGHT; the host, note-ui and the spread pass the date; budgets kept', () => {
  const SP = read('web/note-spread.inline.html'), UI = read('web/note-ui.inline.html'), NOTES = read('workspace/apps/notes/index.html');
  assert.match(YB, /\[data-dside="1"\]>\.payb-date\{left:auto;right:12px\}/, 'a label on a right page sits at its top right (one rule, in the label\'s own style)');
  assert.match(SIDE, /className='payb-date on'/, 'the facing page\'s label is the same element class as the live one (no copy of its style, R3)');
  assert.match(SIDE, /pointer-events:none/, 'a label never takes a press from the page');
  assert.match(YB, /dateOf:\(d\)=>on\?dayDate\(/, 'the book gives the date only while it shows its date line');
  assert.match(NOTES, /date:\(d\)=>book\?book\.dateOf\(d\):''/, 'the Journal passes the date of a day beside the open one');
  assert.match(UI, /dateOf:\(d\)=>\{ try\{ return opts\.edge&&opts\.edge\.date/, 'note-ui hands it to the spread');
  assert.match(SP, /const dates=SS\.dates\(c\)/, 'the spread places the labels through note-spread-side');
  for (const f of ['note-spread', 'note-spread-side', 'note-yearbook']) assert.ok(read(`web/${f}.inline.html`).split('\n').length <= 300, `${f} within the 300-line budget`);
});
