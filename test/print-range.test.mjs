// 按日期打印 · Print a date range (PAPrintRange in web/print-ui.inline.html): the date rules run over the REAL component
// in a vm, and the wiring each piece needs pinned by source. The sheet, the job and the printed sheets in a real browser:
// test/print-range-e2e.test.mjs (Chromium and WebKit; the PDF count in Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const PRINT = read('web', 'print-ui.inline.html');
const JS = [...PRINT.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('window.PAPrintRange='));
const win = {}; vm.runInNewContext(JS, { window: win, Date, Math, String, Number, Error, setTimeout });
const R = win.PAPrintRange;
const at = (y, m, d, h = 12, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();

test('quick picks: today, this week (Monday to Sunday), this month (1st to last day)', () => {
  assert.deepEqual({ ...R.quick('today', at(2026, 12, 9)) }, { from: '2026-12-09', to: '2026-12-09' });
  assert.deepEqual({ ...R.quick('week', at(2026, 12, 9)) }, { from: '2026-12-07', to: '2026-12-13' }, 'a Wednesday');
  assert.deepEqual({ ...R.quick('week', at(2026, 12, 13)) }, { from: '2026-12-07', to: '2026-12-13' }, 'a Sunday is the week\'s last day');
  assert.deepEqual({ ...R.quick('week', at(2026, 12, 31)) }, { from: '2026-12-28', to: '2027-01-03' }, 'across the new year');
  assert.deepEqual({ ...R.quick('month', at(2026, 2, 14)) }, { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual({ ...R.quick('month', at(2028, 2, 14)) }, { from: '2028-02-01', to: '2028-02-29' }, 'a leap February');
});

test('the range is whole local days, either way round; a bad date is refused, not guessed', () => {
  const b = R.bounds('2026-12-07', '2026-12-07');
  assert.equal(b.start, at(2026, 12, 7, 0)); assert.equal(b.end, at(2026, 12, 8, 0), 'To includes its whole day');
  assert.deepEqual({ ...R.bounds('2026-12-09', '2026-12-07') }, { ...R.bounds('2026-12-07', '2026-12-09') }, 'From after To is read the other way round');
  for (const bad of ['', '2026-13-01', '2026-02-30', '7/12/2026', null]) assert.equal(R.bounds(bad, '2026-12-07'), null, String(bad));
});

test('inRange: only notes created in the range, oldest first; none is an empty list, a bad date is null', () => {
  const E = [{ id: 'b', created: at(2026, 12, 7, 18) }, { id: 'a', created: at(2026, 12, 7, 0) }, { id: 'x', created: at(2026, 12, 8, 0) },
    { id: 'y', created: at(2026, 12, 6, 23) }, { id: 'z' }];
  assert.deepEqual(R.inRange(E, '2026-12-07', '2026-12-07').map((e) => e.id), ['a', 'b'], 'midnight belongs to its day; the next midnight does not');
  assert.deepEqual(R.inRange(E, '2026-12-06', '2026-12-08').map((e) => e.id), ['y', 'a', 'b', 'x']);
  assert.deepEqual(R.inRange(E, '2001-01-01', '2001-01-02'), []);
  assert.equal(R.inRange(E, 'nope', '2026-12-07'), null);
  assert.ok(R.MAX_PAGES >= 100, 'the backstop leaves room for a busy month');
});

test('inRange: a note written in the range counts even if created before it (owner 2026-12-09: Today missed the 11-29 note)', () => {
  const E = [{ id: 'old', created: at(2026, 11, 29, 9), updated: at(2026, 12, 9, 23, 30) }, { id: 'stale', created: at(2026, 11, 29, 10), updated: at(2026, 11, 30) }];
  assert.deepEqual(R.inRange(E, '2026-12-09', '2026-12-09').map((e) => e.id), ['old'], 'written late this evening: in Today');
  assert.deepEqual(R.inRange(E, '2026-11-29', '2026-11-29').map((e) => e.id), ['old', 'stale'], 'and still on its own day, oldest first');
  assert.deepEqual(R.inRange(E, '2026-12-10', '2026-12-10'), [], 'the next local day does not hold it');
  assert.deepEqual({ ...R.quick('today', at(2026, 12, 9, 23, 30)) }, { from: '2026-12-09', to: '2026-12-09' }, 'late evening is still today (local, not UTC)');
  assert.equal(R.TXT.note, '这篇笔记 · This note', '中文 first');
});

test('the sheet defaults to the note on screen and offers Print only when the pick holds a note', () => {
  assert.match(PRINT, /set\(pick\(noteAt!=null\?'note':'today'\)\)/, 'This note is the default pick when a page is open');
  assert.match(PRINT, /pdf\.disabled=go\.disabled=none; say\(none\?TXT\.none:''\)/, 'an empty pick disables Print and says why');
  for (const app of [['workspace', 'apps', 'notes'], ['workspace.example', 'apps', 'notes']])
    assert.match(read(...app, 'index.html'), /current:\(\)=>\{ const e=curId&&entryById\(curId\); return \{created:e\?e\.created:blankAt,id:curId\|\|null\}; \}/, `${app.join('/')}: hands the sheet the page on screen`);
});

test('wiring: one job through PAPrint.notes, numbered across notes; the pad prints another note; the Journal and its ⋯', () => {
  assert.match(PRINT, /stampPageNumber\(ctx,c,\(num\?num\.at:0\)\+out\.length\+1,num\?num\.total:plan\.length\)/, 'sheets numbered across the whole job');
  assert.match(PRINT, /window\.PAPrint\.notes\(apis,\{tapAt,inkOnly:c\.inkOnly\(\)/, 'the sheet honours print ink only');
  assert.match(PRINT, /PATips\.register\(\{id:'print-range-sheet'/, 'a one-time tip beside the sheet');
  assert.match(PRINT, /TXT=\{title:'打印日期范围 · Print a date range'/, '中文 first');
  const ui = read('web', 'note-ui.inline.html');
  assert.match(ui, /function printFor\(raw\)\{ const nb=sanitize\(raw\);[\s\S]{0,120}const keep=NB; NB=nb; try\{ return fn\(\.\.\.a\); \} finally\{ NB=keep; \}/, 'NB swapped only inside a synchronous call');
  assert.match(ui, /\n\s*printFor,/, 'the pad API hands out that one printFor (the spread\'s next day uses it too)');
  for (const app of [['workspace', 'apps', 'notes'], ['workspace.example', 'apps', 'notes']]) {
    const src = read(...app, 'index.html');
    assert.match(src, /PANoteFloat\.attach\(\{pad,onPrint:openPrintRange\|\|undefined[,}]/, `${app.join('/')}: ⋯ → Print opens the date range`);
    assert.match(src, /printFor:\(nb\)=>pad\.printFor\(nb\), inkOnly:\(\)=>pad\.printInkOnly\(\), flush:flushAll/, `${app.join('/')}: flushed first, ink-only honoured`);
    assert.match(src, /id:'journal-autohide-meaning'[^\n]*when:\(\)=>autoHideBar/, `${app.join('/')}: the auto-hide tip only for a device that has it on`);
  }
  assert.match(read('web', 'note-float.inline.html'), /run:x\.onPrint\|\|press\('\.pan-hprint'\)/, 'without a host hook ⋯ → Print still prints the open note');
});

test('v5.49.0 follow-ups pinned by source: colour pick is a choice; pen through a tip; phone Text row; dead tip gone', () => {
  const ui = read('web', 'note-ui.inline.html');
  assert.match(ui, /\.pan-sw\[data-color\]'\)\.forEach\(b=>b\.addEventListener\('click',\(\)=>\{ userPicked=true; setColor/, '(a) a colour tap is a pen choice');
  assert.match(ui, /q\('\.pan-sizerange'\)\?\.addEventListener\('input',e=>\{ userPicked=true; setSize/, '(a) a size change too');
  const tips = read('web', 'tips.inline.html');
  assert.match(tips, /tip\.addEventListener\('pointerdown',e=>\{ if\(e\.pointerType!=='pen'\|\|x\.contains\(e\.target\)\) return;/, '(b) only a pen passes through, never on the ✕');
  assert.match(tips, /under\.dispatchEvent\(new PointerEvent\('pointerdown',e\)\)/, '(b) the stroke starts under the tip');
  assert.match(read('web', 'note-float.inline.html'), /@media\(max-width:600px\)\{\.panf\[data-mode=text\]:not\(\.panf-all\)>\.pan-fmt>\[data-cmd=strikeThrough\],\.panf\[data-mode=text\]:not\(\.panf-all\)>\.pan-fmt>\.pan-flink,[^}]*\{display:none!important\}\}/, '(c)');
  assert.doesNotMatch(read('web', 'note-yearbook.inline.html'), /journal-year-book/, '(d) the dead Page-settings tip is gone');
});

test('the job reads the date fields once, at the tap: the title names the range the notes were picked by (nightly 2026-12-09)', () => {
  const body = /const run=async exportPdf=>\{([\s\S]*?)\n    \};/.exec(PRINT);
  assert.ok(body, 'the job body is locatable');
  const busy = body[1].indexOf('dlg._busy=true');
  assert.ok(busy > 0);
  assert.doesNotMatch(body[1].slice(busy), /(from|to)\.value/, 'no date field is read again once the job waits on anything');
  assert.match(body[1], /listFor\(f0,t0,only\)/, "the date range (or This note by id) picked from the values read at the tap");
  assert.match(PRINT, /const listFor=\(f,t,only\)=>only\?theNote\(\):inRange\(c\.entries\(\),f,t\)/);
  assert.match(body[1], /title:f0===t0\?f0:f0\+' – '\+t0/);
});

// Nightly 2026-12-10: the job read This-note-or-range AFTER its flush, so a quick pick tapped while the flush waited
// changed which notes printed. The real sheet code runs here over a minimal stand-in for the <dialog>.
function sheet() {
  const mk = () => ({ dataset: {}, classList: { toggle() {} }, textContent: '', value: '', hidden: false, disabled: false });
  const quick = ['note', 'today', 'week', 'month'].map((q) => { const b = mk(); b.dataset.q = q; return b; });
  const els = {};
  const dlg = Object.assign(mk(), { open: false, setAttribute() {}, addEventListener() {}, showModal() { this.open = true; }, close() { this.open = false; },
    querySelector(s) { const m = /^\[data-q=(\w+)\]$/.exec(s); return m ? quick.find((b) => b.dataset.q === m[1]) : (els[s] || (els[s] = mk())); },
    querySelectorAll() { return quick; } });
  const printed = [], w = { PAPrint: { notes: async (apis) => { printed.push(apis.map((a) => a.id).join(',')); return { ok: true }; } } };
  vm.runInNewContext(JS, { window: w, document: { createElement: () => dlg, body: { appendChild() {} } }, Date, Math, String, Number, Error, setTimeout });
  const t = Date.now(); let release; const flushed = new Promise((ok) => { release = ok; });
  const api = (id) => ({ id, printInfo: () => ({ pages: [1] }) });
  w.PAPrintRange.open({ current: () => ({ id: 'n1', created: t }), entries: () => [{ id: 'n1', created: t, updated: t }, { id: 'n2', created: t + 1, updated: t + 1 }],
    flush: () => flushed, load: async (e) => ({ ok: true, nb: e }), printFor: (nb) => api(nb.id), openNote: () => api('open'), inkOnly: () => false });
  return { tap: (q) => dlg.querySelector(q.startsWith('.') ? q : `[data-q=${q}]`).onclick(), release, printed };
}

test('a quick pick changed while the flush waits does not change which notes print (nightly 2026-12-10)', async () => {
  const a = sheet();                       // opens on 这篇笔记 · This note
  const jobA = a.tap('.paprr-go'); a.tap('today'); a.release(); await jobA;
  assert.deepEqual(a.printed, ['open'], 'tapped Print on This note: the note on screen prints, not the day picked afterwards');
  const b = sheet(); b.tap('today');
  const jobB = b.tap('.paprr-go'); b.tap('note'); b.release(); await jobB;
  assert.deepEqual(b.printed, ['n1,n2'], "tapped Print on Today: the day's notes print, not This note picked afterwards");
});
