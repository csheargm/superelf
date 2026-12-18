// 移到下一天 · A selection dropped on the NEXT DAY's page in the landscape spread moves into that day's note (owner
// 2026-12-17: "a continuous page irrespective of the days"; docs/adr/0064). The pure part (intoDay) and the wiring, read
// from source. The real flow, both engines, is test/note-spread-xday-e2e.test.mjs (+ its two-device case).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { imApplyAdds, imTombstone } from '../lib/page-store.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const XM = read('web/note-xmove.inline.html'), UI = read('web/note-ui.inline.html'), HOST = read('workspace/apps/notes/index.html');
const win = {}; vm.runInNewContext(XM.match(/<script>([\s\S]*?)<\/script>/)[1], { window: win, Date, imApplyAdds, setTimeout, clearTimeout, Promise });
const X = win.PANoteXMove;
const plain = (o) => JSON.parse(JSON.stringify(o));   // out of the vm realm
const stroke = (id, x) => ({ id, c: '#222', w: 0.002, p: [[x, 0.1, 0.5], [x + 0.01, 0.12, 0.5]] });
const day = (strokes = [], images = []) => ({ v: 2, id: 'd1', updated: 1, pages: [{ id: 'd1p0', updated: 1, strokes, images, pageHtml: '' }] });

test('intoDay: the moved strokes and photos join the first page once each, under the ids they carry; both stamps grow', () => {
  const nb = day([stroke('own1', 0.5)]), M = [stroke('m1', 0.2), stroke('m2', 0.3), { id: 'mi', path: 'uploads/a.png', x: 0.1, y: 0.2, w: 0.3, h: 0.2 }];
  assert.equal(X.intoDay(nb, M), true);
  const pg = plain(nb.pages[0]);
  assert.deepEqual(pg.strokes.map((s) => s.id), ['own1', 'm1', 'm2'], 'the day\'s own ink kept, the moved ink added');
  assert.deepEqual(pg.images.map((i) => i.id), ['mi']);
  assert.ok(pg.updated > 1 && nb.updated > 1, 'page and note stamped (the merge picks the changed page)');
  assert.equal(X.intoDay(nb, M), true, 'again (a retry)');
  assert.deepEqual(plain(nb.pages[0]).strokes.map((s) => s.id), ['own1', 'm1', 'm2'], 'a retry adds nothing twice');
});
test('intoDay: an id that day already tombstoned stays gone (never brought back); no page: refused', () => {
  const nb = day(); imTombstone(nb.pages[0], 'm1');
  X.intoDay(nb, [stroke('m1', 0.2), stroke('m2', 0.3)]);
  assert.deepEqual(plain(nb.pages[0]).strokes.map((s) => s.id), ['m2']);
  assert.equal(X.intoDay({ v: 2, pages: [] }, [stroke('m3', 0.1)]), false);
  assert.equal(X.intoDay(null, []), false);
});
test('texts: bilingual, Chinese first; the old "cannot move to another day" refusal is gone', () => {
  for (const k of ['busy', 'fail', 'timeout', 'copied', 'srcFail', 'movedElse', 'xday', 'stale']) assert.match(X.TXT[k], /^[一-鿿]/, `${k}: Chinese first`);
  for (const k of ['busy', 'timeout', 'copied', 'srcFail', 'movedElse', 'xday']) assert.match(X.TXT[k], / · [A-Z]/, `${k}: then English`);
  assert.equal(X.TXT.day, undefined); assert.doesNotMatch(XM, /TXT\.day\b|不能移到另一天/);
  assert.match(X.TXT.xday, /撤销不能移回.* · .*Undo can’t move it back/, 'the one-time tip says Undo cannot move it back');
});
test('the backstop and waits are config read at use time, the backstop above the host read deadline (20 s)', () => {
  assert.ok(X.CFG.dayMs > 20000 && X.CFG.selMs > 0);
  assert.match(XM, /within\(Promise\.resolve\(\)\.then\(\(\)=>N\.edgeEdit\(j\.day,nb=>intoDay\(nb,M,j\.nb\)\)\),CFG\.dayMs\)/);
});
test('order: the next day is written BEFORE the items leave this page, and this note saved BEFORE that day opens', () => {
  const run = XM.indexOf('async function dayRun'), fin = XM.indexOf('async function dayFinish');
  assert.ok(run > 0 && fin > run);
  assert.match(XM.slice(run, fin), /if\(!r\|\|!r\.ok\) return landBack\(/, 'a failed write of the next day lands the items back here');
  const f = XM.slice(fin, XM.indexOf('let pend=null'));
  const at = (re) => { const m = f.match(re); assert.ok(m, `dayFinish has ${re}`); return m.index; };
  assert.ok(at(/a\.splice\(k,1\); N\.imTombstone\(src,it\.id\)/) < at(/await N\.flushSave\(\)/), 'removed (tombstoned) then saved');
  assert.ok(at(/N\.scheduleSave\(\);/) < at(/await N\.flushSave\(\)/), 'marked dirty before the flush (a clean flush writes nothing: found on the mini)');
  assert.ok(at(/await N\.flushSave\(\)/) < at(/N\.openNext\(\)/), 'saved before the open');
  assert.match(f, /if\(!r\|\|!r\.ok\)\{ N\.flash\(TXT\.srcFail\); return; \}/, 'a failed save of this day: no open, the guard retries');
  assert.match(f, /if\(N\.NB!==nb0\|\|!nb0\.pages\.includes\(src\)\)\{ N\.holdEdge\(false\); N\.flash\(TXT\.copied\); return; \}/, 'another note opened meanwhile: a copy on both, never none');
  assert.match(XM, /if\(t\.kind==='day'\) return dayDrop\(L,was,t,src\);/);
  assert.match(read('web/note-spread.inline.html'), /ph:hOf\(s\.i\)\/I\.W,day:s\.kind==='day'\?picDay:null\}\); \}/, 'slotAt names the day painted there');
  assert.match(XM, /N\.curUndo\(\)\.pop\(\); N\.updateUndo\(\);/, 'the lift\'s undo entry goes at the drop (no undo brings a copy back here)');
});
test('note-ui glue: the hooks on N; Undo and Redo wait while a move or an open runs; openNext is one named const', () => {
  assert.match(UI, /edgeEdit:opts\.edge&&opts\.edge\.edit\?\(id,fn\)=>opts\.edge\.edit\(id,fn\):null,holdEdge:v=>\{ edgeBusy=!!v; \}/);
  assert.match(UI, /nextDayIds:\(\)=>\{ const d=nextDay\(\); return d&&d\.entry&&d\.id\?\{entry:d\.entry,nb:d\.id\}:null; \}/);
  assert.match(UI, /function undo\(\)\{ const st=curUndo\(\); if\(!st\.length\|\|\(edgeBusy&&!previewing\)\) return;/);
  assert.match(UI, /function redo\(\)\{ const rt=curRedo\(\); if\(!rt\.length\|\|\(edgeBusy&&!previewing\)\) return;/);
  assert.equal((UI.match(/const openNext=\(\)=>\{/g) || []).length, 1);
});
test('host: edge.edit reads, changes a copy, writes, then the copy and the row; the save hook shares stampEntry (R3)', () => {
  const m = HOST.match(/edit:async\(id,fn\)=>\{[\s\S]*?return \{ok:true\}; \}\},/); assert.ok(m, 'the edit hook');
  const h = m[0], at = (s) => { const i = h.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('id===curId') < at('await loadNote(id)') && at('await loadNote(id)') < at('structuredClone(r.data)') && at('fn(nb)') < at('await writeNote(id,nb)')
    && at('await writeNote(id,nb)') < at('VISITS.put(id,nb)') && at('VISITS.put(id,nb)') < at('stampEntry('), 'refuse the open note, read, copy, fn, write, copy, row');
  assert.match(h, /if\(!w\.ok\) return w;/, 'a failed write changes no copy and no row');
  assert.equal((HOST.match(/stampEntry\(e,nb\);/g) || []).length, 1, 'the save hook stamps through stampEntry');
  assert.equal((HOST.match(/e\.preview=previewOf\(nb\); e\.derived=derivedTitleOf\(nb\);/g) || []).length, 1, 'one stamp, not two copies');
  for (const f of ['shared-apps/notes/index.html', 'workspace.example/apps/notes/index.html']) assert.doesNotMatch(read(f), /peek:\(d\)=>/, `${f}: no next-day picture, so no day slot to drop on`);
});
test('budgets: note-xmove within 300 lines and every function within 50', () => {
  const lines = XM.split('\n'); assert.ok(lines.length <= 300, `${lines.length} lines`);
  for (const name of ['dayDrop', 'dayRun', 'landBack', 'dayFinish', 'pickUp', 'drop']) {
    const i = lines.findIndex((l) => new RegExp(`function ${name}\\(`).test(l)); assert.ok(i >= 0, name);
    let j = i + 1; while (j < lines.length && !/^\s{4}(\/\/|function|async function|let |const |if\(|return )/.test(lines[j])) j++;
    assert.ok(j - i <= 50, `${name}: ${j - i} lines`);
  }
});

// Review B1 (2026-12-17): the move keyed the next day on the copy's NOTEBOOK id, but the host's edit looks days up by their
// ENTRY id, and in real Journals the two always differ, so every move was refused. Each id now goes where it belongs.
test('ids: edit gets the ENTRY id (host edge.entry), the painted-copy check and pickUp the NOTEBOOK id', () => {
  assert.match(UI, /entry=raw&&opts\.edge\.entry\?opts\.edge\.entry\(1\):null;/, 'nextDay asks the host for the entry id of the same step');
  assert.match(UI, /return \{id:raw\.id,entry:typeof entry==='string'\?entry:null,/);
  assert.match(XM, /const d=N\.nextDayIds\(\);[^\n]*\n\s*if\(!N\.edgeEdit\|\|!t\.day\|\|!d\|\|t\.day!==d\.nb\) return refuse\(/, 'the painted notebook id must be the next day\'s, else refused');
  assert.match(XM, /day:d\.entry,nb:d\.nb,/, 'edit is called with the entry id');
  assert.match(XM, /const d=N\.nextDayIds\(\); if\(N\.NB!==nb0\|\|!d\|\|d\.entry!==j\.day\)/);
  assert.match(XM, /NB&&NB\.id===p\.nb&&/, 'pickUp matches the opened pad by its notebook id');
  assert.doesNotMatch(XM + UI, /nextDayId\b/, 'the one-id hook is gone');
  assert.match(HOST, /const edgeStep=\(d\)=>\{[^\n]*PAYearBook\.step\(S\.entries,curId,d,Date\.now\(\)\)/);
  assert.match(HOST, /peek:\(d\)=>\{ const t=edgeStep\(d\); return t\?seen\(t\.id\):null; \}/);
  assert.match(HOST, /entry:\(d\)=>\{ const t=edgeStep\(d\); return t\?t\.id:null; \}/, 'the entry hook names the same step\'s entry id');
});
test('intoDay: a note read that is not the one painted (another notebook id) is refused, never written into', () => {
  const nb = day([stroke('a', 0.1)]); nb.id = 'nbD1';
  assert.equal(X.intoDay(nb, [stroke('m1', 0.2)], 'nbOther'), false);
  assert.deepEqual(plain(nb.pages[0].strokes).map((x) => x.id), ['a'], 'nothing added');
  assert.equal(X.intoDay(nb, [stroke('m1', 0.2)], 'nbD1'), true);
  assert.deepEqual(plain(nb.pages[0].strokes).map((x) => x.id), ['a', 'm1']);
});
