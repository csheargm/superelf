// PAHeldInk (web/held-ink.js): ink drawn on a note copy shown before the node's read landed is kept as ONE IndexedDB
// record per stroke, only added and deleted, never rewritten, so two tabs never overwrite each other (coordinator
// 2026-12-12: the whole-file store let a second tab's sync drop the first tab's ink). One tab drains at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeIndexedDB } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
const HELD = between(SHELL, '/* ══ PA_HELD_INK ══', '/* ══ PA_HELD_INK_END');
const HELD_CORE = HELD.slice(HELD.indexOf('*/') + 2, HELD.indexOf('const PAHeldInk='));
// eslint-disable-next-line no-new-func
const { offDb, makeHeldInk, HI_DB, HI_DB_VERSION, hiUpgrade } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\n${HELD_CORE}\nreturn { offDb, makeHeldInk, HI_DB, HI_DB_VERSION, hiUpgrade };`)();

// Two tabs: one IndexedDB, one lock manager (navigator.locks is per origin, as IndexedDB is).
function twoTabs() {
  const f = fakeIndexedDB(); let held = false;
  const lock = (fn) => { if (held) return Promise.resolve(fn(null)); held = true; return Promise.resolve(fn({})).finally(() => { held = false; }); };
  const mk = () => makeHeldInk({ db: offDb(f.idb, HI_DB, HI_DB_VERSION, hiUpgrade), uid: () => 'u1', now: () => Date.now(), lock });
  return { a: mk(), b: mk() };
}
const S = (n) => ({ c: '#141414', w: 0.004, p: [[0.1, n, 0.5]] });

test('two tabs keep their strokes side by side: nothing one tab writes removes the other\'s', async () => {
  const { a, b } = twoTabs();
  assert.deepEqual(await a.put('notes', [{ note: 'n1', pid: 'p1', sid: 'a1', stroke: S(0.1) }]), { ok: true });
  assert.deepEqual(await b.put('notes', [{ note: 'n1', pid: 'p1', sid: 'b1', stroke: S(0.2) }]), { ok: true });
  await a.put('notes', [{ note: 'n1', pid: 'p1', sid: 'a2', stroke: S(0.3) }]);
  const rows = (await a.list('notes', false)).rows.map((r) => r.sid).sort();
  assert.deepEqual(rows, ['a1', 'a2', 'b1']);
  // A drain in tab A deletes only what it merged; tab B's stroke written meanwhile stays.
  await a.done('notes', [{ note: 'n1', pid: 'p1', sid: 'a1' }, { note: 'n1', pid: 'p1', sid: 'a2' }]);
  await b.put('notes', [{ note: 'n1', pid: 'p1', sid: 'b2', stroke: S(0.4) }]);
  assert.deepEqual((await b.list('notes', false)).rows.map((r) => r.sid).sort(), ['b1', 'b2']);
});

test('one tab drains at a time; the claim is released by done(release)', async () => {
  const { a, b } = twoTabs();
  await a.put('notes', [{ note: 'n1', pid: 'p1', sid: 'a1', stroke: S(0.1) }]);
  const la = await a.list('notes', true);
  assert.equal(la.rows.length, 1, 'tab A holds the drain and sees the stroke');
  assert.deepEqual(await b.list('notes', true), { ok: true, rows: [], busy: true }, 'tab B is told another tab drains');
  await a.done('notes', [], true, 'not-the-token'); await new Promise((r) => setTimeout(r, 0));
  assert.equal((await b.list('notes', true)).busy, true, 'a stale token (an old frame) releases nothing');
  await a.done('notes', [], true, la.token); await new Promise((r) => setTimeout(r, 0));
  const lb2 = await b.list('notes', true); assert.equal(lb2.rows.length, 1, 'after the release tab B may drain');
  await b.done('notes', [], true, lb2.token);
  const lb = await b.list('notes', false); assert.equal(lb.token, null, 'a plain list claims nothing');
});

test('a stroke id already stored is never rewritten; bad records are refused', async () => {
  const { a } = twoTabs();
  await a.put('notes', [{ note: 'n1', pid: 'p1', sid: 's', stroke: S(0.1) }]);
  await a.put('notes', [{ note: 'n1', pid: 'p1', sid: 's', stroke: S(0.9) }]);
  assert.deepEqual((await a.list('notes', false)).rows.map((r) => r.stroke.p[0][1]), [0.1]);
  assert.equal((await a.put('notes', [{ note: 'n|x', pid: 'p1', sid: 't', stroke: S(0.1) }])).ok, false);
  assert.equal((await a.put('notes', 'nope')).ok, false);
});

test('a put is answered only after its transaction commits; a full disk is a failure, not a silent loss', async () => {
  const f = fakeIndexedDB();
  const h = makeHeldInk({ db: offDb(f.idb, HI_DB, HI_DB_VERSION, hiUpgrade), uid: () => 'u1', now: () => 1, lock: null });
  f.state.quota = true;
  await assert.rejects(h.put('notes', [{ note: 'n1', pid: 'p1', sid: 'q', stroke: S(0.1) }]));
});

test('an imported stroke, once merged, leaves a tombstone: the same old file can never bring it back', async () => {
  const { a } = twoTabs();
  const rec = { note: 'n1', pid: 'p1', sid: 'v1-oldtab-0', stroke: S(0.1) };
  await a.put('notes', [rec]); await a.done('notes', [rec]);
  await a.put('notes', [rec]);   // the next session imports the old file again
  assert.deepEqual((await a.list('notes', false)).rows, [], 'not listed again: no resurrected or doubled stroke');
  const own = { note: 'n1', pid: 'p1', sid: 'abc', stroke: S(0.2) };
  await a.put('notes', [own]); await a.done('notes', [own]); await a.put('notes', [own]);
  assert.equal((await a.list('notes', false)).rows.length, 1, 'CONTROL: a stroke of this version is deleted, not tombstoned (its id is never reused)');
});

// PANote's addCopies (web/note-ui.inline.html): held strokes join a page one copy each; two identical strokes stay two,
// and a copy another tab already saved is not doubled (GPT review r5: identical strokes collapsed into one).
import fs from 'node:fs';
const NOTE_UI = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const ADD_SRC = /function heldKey\(s\)\{[^\n]*\n\s*function addCopies\(pg,strokes\)\{[\s\S]*?return n; \}/.exec(NOTE_UI)[0];
// eslint-disable-next-line no-new-func
const addCopies = new Function(`${ADD_SRC}\nreturn addCopies;`)();
test('identical held strokes stay as many as were drawn; one already on the page is not doubled', () => {
  const dot = S(0.5), pg = { strokes: [] };
  assert.equal(addCopies(pg, [dot, dot]), 2, 'two taps at one spot: two strokes');
  assert.equal(addCopies(pg, [dot, dot]), 0, 'again (a retry, or another tab saved them): nothing added');
  assert.equal(addCopies(pg, [dot, dot, dot]), 1, 'a third tap: one more');
  assert.equal(pg.strokes.length, 3);
});

// GPT review r6: a stroke drawn on a shown copy carries a one-off mark (s.h), so a dot drawn on top of an identical
// dot already on the page is a different stroke: addCopies keeps both.
test('a held dot on top of an identical saved dot is kept: the held mark tells them apart', () => {
  assert.match(NOTE_UI, /if\(previewing\) s\.h=/, 'strokes drawn during a preview carry the held mark');
  const saved = S(0.5), held = { ...S(0.5), h: 'k1' }, pg = { strokes: [saved] };
  assert.equal(addCopies(pg, [held]), 1, 'the held dot joins the page');
  assert.equal(pg.strokes.length, 2);
  // control: without the mark the two are one stroke, and the held dot would be lost
  assert.equal(addCopies({ strokes: [saved] }, [S(0.5)]), 0);
  // a held stroke the user moved (same mark, new points) is still there: never added back beside it (GPT r7)
  const moved = { ...held, p: [[0.9, 0.9, 0.5]] }, pg2 = { strokes: [saved, moved] };
  assert.equal(addCopies(pg2, [held]), 0);
});
