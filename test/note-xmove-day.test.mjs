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
  assert.equal(X.intoDay(nb, M), false, 'again: nothing would arrive, so the move is refused');
  assert.deepEqual(plain(nb.pages[0]).strokes.map((s) => s.id), ['own1', 'm1', 'm2'], 'and nothing is added twice');
});
test('intoDay: an id that day already tombstoned stays gone, and fewer arriving than sent refuses the move; no page: refused', () => {
  const nb = day(); imTombstone(nb.pages[0], 'm1');
  assert.equal(X.intoDay(nb, [stroke('m1', 0.2), stroke('m2', 0.3)]), false, 'one of two would arrive: refused (the caller writes nothing)');
  assert.ok(!plain(nb.pages[0]).strokes.some((s) => s.id === 'm1'), 'm1 never brought back');
  assert.equal(X.intoDay({ v: 2, pages: [] }, [stroke('m3', 0.1)]), false);
  assert.equal(X.intoDay(null, []), false);
});
test('texts: bilingual, Chinese first; the old "cut, turn, paste" refusal is gone', () => {
  for (const k of ['busy', 'fail', 'timeout', 'offline', 'gone', 'idle', 'copied', 'srcFail', 'movedElse', 'xday', 'stale']) assert.match(X.TXT[k], /^[一-鿿]/, `${k}: Chinese first`);
  for (const k of ['busy', 'timeout', 'offline', 'gone', 'idle', 'copied', 'srcFail', 'movedElse', 'xday']) assert.match(X.TXT[k], / · [A-Z]/, `${k}: then English`);
  assert.equal(X.TXT.day, undefined); assert.doesNotMatch(XM, /TXT\.day\b|不能移到另一天：请剪切/);
  assert.match(X.TXT.offline, /^离线时不能移到另一天.* · Can’t move to another day while offline/);
  assert.match(X.TXT.srcFail, /两天都有.* · .*both days/, 'a failed save of this day says the items are on both days');
  assert.match(X.TXT.xday, /撤销不能移回.* · .*Undo can’t move it back/, 'the one-time tip says Undo cannot move it back');
});
test('the backstop and waits are config read at use time, the backstop above the host read deadline (20 s)', () => {
  assert.ok(X.CFG.dayMs > 20000 && X.CFG.selMs > 0 && X.CFG.idleMs > 20000, 'idleMs above the guard write deadline (SAVE_TIMEOUT_MS 20 s)');
  assert.match(XM, /within\(Promise\.resolve\(\)\.then\(\(\)=>N\.edgeEdit\(j\.day,nb=>intoDay\(nb,M,j\.nb,j\.dir,j\.pageId\)\)\),CFG\.dayMs\)/);
});
test('order: this day settles, the next day is written, the items leave this page and that write is confirmed, then that day opens', () => {
  const run = XM.indexOf('async function dayRun'), land = XM.indexOf('function landBack'), lv = XM.indexOf('async function leave'), od = XM.indexOf('function openDay');
  assert.ok(run > 0 && land > run && lv > land && od > lv);
  const r = XM.slice(run, land), at = (t, re) => { const m = t.match(re); assert.ok(m, `has ${re}`); return m.index; };
  assert.ok(at(r, /const w=await settle\(\); if\(w&&w\.late\) return landBack\(j,TXT\.idle\);/) < at(r, /N\.edgeEdit\(/), 'B3: this day settled before the next day is written; a stuck save refuses');
  assert.match(r, /if\(!r\|\|!r\.ok\) return landBack\(j,failText\(r\)\);/, 'a failed or unconfirmed write of the next day: refused, items back');
  assert.match(r, /try\{ saved=await leave\(j\); \} finally \{ moving=false; N\.holdEdge\(false\); \}\n\s*if\(saved\)\{ unbusy\(\); openDay\(j\); \}/, 'the pad is always let go; the open only after a confirmed save');
  const f = XM.slice(lv, od);
  assert.ok(at(f, /await settle\(\)/) < at(f, /a\.splice\(k,1\); N\.imTombstone\(src,it\.id\)/), 'B3: earlier writes settled before the removal');
  assert.ok(at(f, /a\.splice\(k,1\); N\.imTombstone\(src,it\.id\)/) < at(f, /N\.guard\.allowShrink\(\)/) && at(f, /N\.guard\.allowShrink\(\)/) < at(f, /await within\(N\.flushSave\(\),CFG\.idleMs\)/));
  assert.match(f, /if\(N\.page\(\)===src\)\{ N\.curUndo\(\)\.length=0; N\.curRedo\(\)\.length=0; \}/, 'B1: the source page history goes with the items');
  assert.ok(at(f, /N\.scheduleSave\(\);/) < at(f, /await within\(N\.flushSave\(\)/), 'marked dirty before the flush (a clean flush writes nothing)');
  assert.match(f, /if\(!r\|\|!r\.ok\)\{ N\.flash\(TXT\.srcFail\); return false; \}/, 'a failed save of this day: no open, said, the guard retries');
  assert.match(f, /if\(!here\(\)\|\|!w\|\|w\.late\)\{ N\.flash\(TXT\.copied\); return false; \}/, 'another note opened, or a stuck write: a copy on both, never none');
  assert.match(XM, /function landBack\(j,msg\)\{[^\n]*\n[^\n]*\n[^\n]*\n\s*moving=false; N\.holdEdge\(false\);/, 'a refusal lets the pad go');
  assert.match(XM, /if\(t\.kind==='day'\) return dayDrop\(L,was,t,src\);/);
  assert.match(read('web/note-spread.inline.html'), /ph:hOf\(s\.i\)\/I\.W,day:s\.kind==='day'\?picDay:null,pg:picPg\}\); \}/, 'slotAt names the day painted there');
  assert.match(XM, /N\.curUndo\(\)\.pop\(\); N\.updateUndo\(\);/, 'the lift\'s undo entry goes at the drop (no undo brings a copy back here)');
});
test('the refusal hint follows the host answer: offline, deleted elsewhere, a timeout or a sent write unanswered, anything else', () => {
  const m = XM.match(/const failText=(r=>[\s\S]*?TXT\.fail\+\(r\.error\|\|''\));/); assert.ok(m);
  const ft = vm.runInNewContext(m[1], { TXT: X.TXT });
  assert.equal(ft({ ok: false, code: 'network' }), X.TXT.offline); assert.equal(ft({ ok: false, code: 'offline' }), X.TXT.offline);
  assert.equal(ft({ ok: false, code: 'note_deleted' }), X.TXT.gone);
  assert.equal(ft({ ok: false, late: true }), X.TXT.timeout); assert.equal(ft({ ok: false, code: 'timeout' }), X.TXT.timeout);
  // The write left and its answer was lost (the node may hold it): the text names the possible copy, never "offline".
  assert.equal(ft({ ok: false, code: 'network', sent: true }), X.TXT.timeout);
  assert.match(X.TXT.timeout, /^移到另一天未获确认，内容留在原处；若那一天也出现了，删掉一份即可 · .*delete one copy$/, 'Chinese first; names the copy');
  assert.doesNotMatch(X.TXT.offline, /delete|删掉/, 'CONTROL: the offline text names no copy (so it must never follow a sent write)');
  assert.equal(ft({ ok: false, code: 'server-error', error: 'x' }), X.TXT.fail + 'x');
  // After a send, an unknown code or a proxy's 5xx (saveNode marks both sent) names the copy, never "stay here".
  assert.equal(ft({ ok: false, code: 'mystery', error: 'x', sent: true }), X.TXT.timeout);
  assert.equal(ft({ ok: false, code: 'server-error', status: 502, error: 'x', sent: true }), X.TXT.timeout);
});
test('saveNode verdicts (allowlist): only a node refusal made before its commit is "not written"; anything else after a send is sent', () => {
  const LS = read('web/local-save.js'), src = LS.match(/^const LS_NOT_WRITTEN_409=[^\n]*\n^const lsNotWritten=[^\n]*$/m); assert.ok(src);
  const notWritten = vm.runInNewContext(src[0] + '\nlsNotWritten', {});
  const answer = (r) => (!r || !r.ok) && (notWritten(r) ? r : { code: 'error', error: 'no answer', ...r, ok: false, sent: true });   // saveNode's line (pinned below)
  const ft = vm.runInNewContext(XM.match(/const failText=(r=>[\s\S]*?TXT\.fail\+\(r\.error\|\|''\));/)[1], { TXT: X.TXT });
  for (const r of [{ ok: false, code: 'note_deleted' }, { ok: false, code: 'missing_pages', missing: [] }, { ok: false, code: 'no_note' },
    { ok: false, code: 'bad-request', status: 400 }, { ok: false, code: 'bad-request', status: 408 }, { ok: false, code: 'too-large', status: 413 },
    { ok: false, code: 'unauthorized', status: 401 }, { ok: false, code: 'unauthorized', status: 403 }, { ok: false, code: 'not-found', status: 404 }]) {
    assert.equal(notWritten(r), true, JSON.stringify(r)); assert.ok(!answer(r).sent, `${JSON.stringify(r)}: nothing written, the plain text is true`);
  }
  for (const r of [{ ok: false, code: 'network' }, { ok: false, code: 'timeout' }, { ok: false, code: 'server-error', status: 502 },
    { ok: false, code: 'server-error', status: 524 }, { ok: false, code: 'server-error', status: 500 }, { ok: false, code: 'mystery' },
    { ok: false, code: 'bad-request', status: 502 }, { ok: false, code: 'note_deleted', status: 500 }, { ok: false }, { foo: 1 }, null]) {
    assert.equal(notWritten(r), false, JSON.stringify(r));
    const a = answer(r); assert.equal(a.ok, false); assert.equal(a.sent, true, JSON.stringify(r));
    assert.equal(ft(a), X.TXT.timeout, `${JSON.stringify(r)} after a send: the text names the possible copy`);
  }
});
test('note-ui glue: the hooks on N; Undo and Redo wait while a move or an open runs; openNext is one named const', () => {
  assert.match(UI, /edgeEdit:opts\.edge&&opts\.edge\.edit\?\(id,fn\)=>opts\.edge\.edit\(id,fn\):null,holdEdge:v=>\{ edgeBusy=!!v; \}/);
  assert.match(UI, /dayIds:dir=>\{ const d=dayPic\(dir\); return d&&d\.entry&&d\.id\?\{entry:d\.entry,nb:d\.id\}:null; \}/);
  assert.match(UI, /function undo\(\)\{ const st=curUndo\(\); if\(!st\.length\|\|\(edgeBusy&&!previewing\)\) return;/);
  assert.match(UI, /function redo\(\)\{ const rt=curRedo\(\); if\(!rt\.length\|\|\(edgeBusy&&!previewing\)\) return;/);
  assert.equal((UI.match(/const openNext=\(\)=>/g) || []).length, 1);
  assert.match(UI, /async function setTool\(t,point\)\{[\s\S]{0,400}if\(sx&&sx\.xmove&&sx\.xmove\.busy\(\)\)\{ flash\(window\.PANoteXMove\.TXT\.busy\); return; \}/, 'RV9: no tool switch while the move runs');
  assert.match(XM, /return \{lift,lifted,frame,drop,swap,tip,busy:\(\)=>moving\};/);
});
test('host: edge.edit reads, changes a copy, has the NODE confirm the write, then the copy and the row (stampEntry, R3)', () => {
  const m = HOST.match(/edit:async\(id,fn\)=>\{[\s\S]*?return \{ok:true\}; \}\},/); assert.ok(m, 'the edit hook');
  const h = m[0], at = (s) => { const i = h.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('id===curId') < at('await loadNote(id)') && at('await loadNote(id)') < at('structuredClone(r.data)') && at('fn(nb)') < at('await paSaveNode(entryPath(id),JSON.stringify(nb))')
    && at('await paSaveNode(') < at('VISITS.put(id,nb)') && at('VISITS.put(id,nb)') < at('stampEntry('), 'refuse the open note, read, copy, fn, node write, copy, row');
  assert.doesNotMatch(h, /writeNote\(/, 'B4: never the local-first writer (a local-only copy can be lost to another device\'s delete)');
  assert.match(h, /if\(r\.data&&r\.data\.deleted===true\) return \{ok:false,code:'note_deleted'/, 'a day deleted elsewhere: refused with its code');
  assert.match(h, /if\(!w\.ok\) return w;/, 'a failed write changes no copy and no row');
  assert.match(HOST, /_wait\[id\]=m=>\{ clearTimeout\(t\); res\(m&&m\.ok===true&&m\.node===true\?\{ok:true\}:\{ok:false,code:String\(\(m&&m\.code\)\|\|''\)/, 'ok only with the node\'s word; the code kept');
  assert.match(HOST, /parent\.postMessage\(\{pa:'req',id,kind:'save-node',path,data\},'\*'\)/);
  assert.equal((HOST.match(/stampEntry\(e,nb\);/g) || []).length, 1, 'the save hook stamps through stampEntry');
  assert.match(HOST, /\/\/ The row of a note just written[^\n]*\n\/\/ One place for the save hook and the next-day move \(edge\.edit\) \(R3\)\.\nfunction stampEntry\(e,nb\)\{/, 'its comment sits above it');
  for (const f of ['shared-apps/notes/index.html', 'workspace.example/apps/notes/index.html']) {
    const c = read(f); assert.doesNotMatch(c, /peek:\(d\)=>|stampEntry|save-node/, `${f}: untouched by the move (no day slot to drop on; B5)`);
  }
});
test('shell: kind save-node goes to PALocalSave.saveNode (no local row, no queue); it syncs this note first and refuses an unsynced one', () => {
  const SH = read('web/index.html'), LS = read('web/local-save.js');
  assert.match(SH, /\} else if\(m\.kind==='save-node'\)\{[^\n]*\n[^\n]*\n[^\n]*relayBadPath\(\)\);\n\s*reply\(await appFrameSave\(fr,m\.path,PALocalSave\.saveNode\(appSlug,m\.path,m\.data\)\)\);/);
  const f = LS.slice(LS.indexOf('async function saveNode('), LS.indexOf('// A notebook this device cannot keep'));
  assert.ok(f.indexOf('syncNow(mine)') < f.indexOf('pushText(') && f.indexOf("code:'not_synced'") < f.indexOf('pushText('), 'this note\'s rows first; a dirty one left refuses');
  assert.doesNotMatch(f, /direct\(|PAOffline|d\.db\.update\(LS_ROWS,key/, 'never the offline queue, never a new local row');
  assert.match(f, /if\(!got\.r\|\|!got\.r\.ok\) return lsNotWritten\(got\.r\)\?got\.r:\{code:'error',error:'no answer',\.\.\.got\.r,ok:false,sent:true\};/,
    'INVERTED: only a definitive node verdict is the answer as is; every other failure after the POST carries sent');
  assert.match(f, /return \{ok:true,node:true,/);
});
test('budgets: note-xmove within 300 lines and every function within 50', () => {
  const lines = XM.split('\n'); assert.ok(lines.length <= 300, `${lines.length} lines`);
  for (const name of ['dayDrop', 'dayRun', 'landBack', 'leave', 'openDay', 'pickUp', 'drop']) {
    const i = lines.findIndex((l) => new RegExp(`function ${name}\\(`).test(l)); assert.ok(i >= 0, name);
    let j = i + 1; while (j < lines.length && !/^\s{4}(\/\/|function|async function|let |const |if\(|return )/.test(lines[j])) j++;
    assert.ok(j - i <= 50, `${name}: ${j - i} lines`);
  }
});

// Review B1 (2026-12-17): the move keyed the next day on the copy's NOTEBOOK id, but the host's edit looks days up by their
// ENTRY id, and in real Journals the two always differ, so every move was refused. Each id now goes where it belongs.
test('ids: edit gets the ENTRY id (host edge.entry), the painted-copy check and pickUp the NOTEBOOK id', () => {
  assert.match(UI, /raw=opts\.edge\.peek\(d\); entry=limit===1&&raw&&opts\.edge\.entry\?opts\.edge\.entry\(d\):null;/, 'nextDay (dayPic) asks the host for the entry id of the same step');
  assert.match(UI, /return \{id:raw\.id,pg:[^,]*,entry:typeof entry==='string'\?entry:null,/);
  assert.match(XM, /const dir=t\.i<0\?-1:1, d=N\.dayIds\(dir\);[^\n]*\n\s*if\(!N\.edgeEdit\|\|!t\.day\|\|!d\|\|t\.day!==d\.nb\) return refuse\(/, 'the painted notebook id must be the next day\'s, else refused');
  assert.match(XM, /day:d\.entry,nb:d\.nb,/, 'edit is called with the entry id');
  assert.match(XM, /const d=N\.dayIds\(j\.dir\); if\(N\.NB!==j\.nb0\|\|!d\|\|d\.entry!==j\.day\)/);
  assert.match(XM, /NB&&NB\.id===p\.nb&&/, 'pickUp matches the opened pad by its notebook id');
  assert.doesNotMatch(XM + UI, /nextDayId\b/, 'the one-id hook is gone');
  assert.match(HOST, /const edgeAt=\(d\)=>[^\n]*PAYearBook\.step\(journalRows\(\),curId,d,Date\.now\(\)\)/);
  assert.match(HOST, /const edgeStep=\(d\)=>\{ const t=Math\.abs\(d\)>1\?dayAt\(d\):edgeAt\(d\); return t&&!t\.blank\?t:null; \}/, 'peek and entry name a written day only');
  assert.match(UI, /Object\.assign\(nextSheet\(\),\{id:null,pg:null,entry:null,blank:true\}\)/, 'today\'s blank page has no ids: nextDayIds is null there, so no move goes into it');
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

test('a changed last page cannot receive a photo intended for the preceding page', () => {
  const nb = day([]); nb.id = 'left';
  nb.pages[0].id = 'replacement';
  const photo = { id: 'moved', path: 'uploads/picture.png' };
  assert.equal(X.intoDay(nb, [photo], 'left', -1, 'painted'), false);
  assert.equal(nb.pages[0].images.length, 0);
});
