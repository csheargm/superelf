// 经文先显示 · The Bible draws a chapter's text before its verse notes (ADR 0060 P3, web/bible-first.inline.html).
// The Bible's REAL load() (sliced from the shipped page) runs against fakes that answer when the test says, so the order of
// the requests and of the drawing is observable. Switch on: the text's request goes out first and the text is drawn while
// the notes are still out; the verses are locked until they land. Switch off: the same requests in the same order as
// origin/main's load() (its source, from git). A chapter switch during a slow note read never shows another chapter's
// notes or ink. Then the component's ask (no answer = today's order), the shell's answer, and the pins.
// R11: searched "verses first", "bible_verses_first", "cf-flags", "notesWait", "笔记加载中" in web/, shared-apps/, test/: none before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './helpers-app.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { skipIf } from './helpers-skip.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const COMP = read('web/bible-first.inline.html');
const COMP_JS = COMP.slice(COMP.indexOf('<script>') + 8, COMP.lastIndexOf('</script>'));
const BIBLES = ['shared-apps/bible/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html'];
const BASE = (() => { try { return execFileSync('git', ['show', 'origin/main:workspace/apps/bible/index.html'], { cwd: ROOT, encoding: 'utf8' }); } catch { return null; } })();
const BASE_HAS_P3 = !!(BASE && BASE.includes('PABibleFirst'));   // once P3 is on origin/main the control compares against the switch-off branch itself

function component(timers = { setTimeout, clearTimeout }) {
  const window = {};
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(window, timers.setTimeout, timers.clearTimeout);
  return window.PABibleFirst;
}
// load() and the P3 lock helpers right after it, from a Bible page's source.
function loadSlice(src) {
  const c = src.indexOf('async function load(){'), d = src.indexOf('\n}\n', c) + 3;
  const w = src.indexOf('const notesWaitSay=', d);
  return src.slice(c, d) + (w > 0 ? src.slice(d, src.indexOf('\n', w) + 1) : '');
}
// A harness: every request and every draw is logged in order; each read answers when the test calls it.
function harness(src, { on }) {
  const log = [], pend = new Map();
  let annSeq = 0;
  const key = (b, c) => `${b}:${c}`;
  const hold = (k, fn) => new Promise((res) => pend.set(k, () => fn(res)));
  const ctx = {
    _loadSeq: 0, _rhBoot: null, bookIdx: 42, chapter: 3, ANN: {}, ANN_LOADING: false,
    selV: { clear() {} }, updateFab() {}, fillChapters() {}, recordWhenRead() {}, followSelection() {},
    document: { getElementById: () => ({ set innerHTML(v) { if (/无法加载/.test(v)) log.push('text-failed'); }, firstChild: { isConnected: false } }) }, chapterFailed: (el, html) => { el.innerHTML = html; },
    INK: { load: (x) => log.push(`ink ${JSON.stringify(x)}`) },
    VM: { render: () => log.push(`marks ${ctx.ANN.ch || '-'}`) },
    renderDots: () => log.push(`dots ${ctx.ANN.ch || '-'}`),
    renderVerses: (vs) => log.push(`text ${vs[0]} (notes ${ctx.ANN_LOADING ? 'out' : ctx.ANN.ch || '-'})`),
    annNotice: (m, kind, k) => log.push(`notice ${k}`), paNoticeOk: (k) => log.push(`notice-ok ${k}`),
    setTimeout, clearTimeout, Promise,
    paFlags: () => { log.push('ask'); return Promise.resolve({ ok: true, bible: on }); },
    paBible: (b, c) => { const k = key(b - 1, c); log.push(`req bible ${k}`); return hold(`bible ${k}`, (res) => res({ ok: true, data: { verses: [k] } })); },
    loadAnn: () => { const s = ++annSeq, k = key(ctx.bookIdx, ctx.chapter); ctx.ANN_LOADING = true; ctx.ANN = {}; log.push(`req data ${k}`);
      return hold(`data ${k}`, (res) => { if (s !== annSeq) return res(false); ctx.ANN = { ch: k, ink: [`ink-of-${k}`] }; ctx.ANN_LOADING = false; res(true); }); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(ctx, setTimeout, clearTimeout);   // the real component
  ctx.PABibleFirst = ctx.window.PABibleFirst;
  vm.runInContext(loadSlice(src) + ';globalThis.load=load;globalThis.locked=()=>typeof notesWait==="function"&&notesWait();', ctx);
  const tick = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  const answer = async (k) => { assert.ok(pend.has(k), `${k} was asked (asked: ${[...pend.keys()]})`); pend.get(k)(); pend.delete(k); await tick(); };
  return { ctx, log, pend, tick, answer, go: (b, c) => { ctx.bookIdx = b; ctx.chapter = c; return ctx.load(); } };
}
const BRANCH = read('workspace/apps/bible/index.html');
const reqs = (log) => log.filter((l) => l.startsWith('req '));

test('switch on: the chapter text is asked first and drawn while the notes are out; the verses are locked until they land', async () => {
  const h = harness(BRANCH, { on: true });
  const p = h.ctx.load(); await h.tick();
  assert.deepEqual(reqs(h.log), ['req bible 42:3', 'req data 42:3'], 'the text first, the notes right behind it (both in flight)');
  await h.answer('bible 42:3');
  assert.ok(h.log.includes('text 42:3 (notes out)'), `the verses are on screen before the notes (${h.log})`);
  assert.equal(h.ctx.locked(), true, 'locked: no note, mark or ink on the verses yet');
  await h.answer('data 42:3'); await p;
  assert.equal(h.ctx.locked(), false, 'unlocked once the notes are in');
  const after = h.log.slice(h.log.indexOf('text 42:3 (notes out)'));
  for (const l of ['ink ["ink-of-42:3"]', 'dots 42:3', 'marks 42:3', 'notice-ok notes-wait']) assert.ok(after.includes(l), `then ${l} (${after})`);
});

test('switch on: load() resolves only after the notes landed, so a caller that opens a note still finds them', async () => {
  const h = harness(BRANCH, { on: true });
  let done = false; const p = h.ctx.load().then(() => { done = true; }); await h.tick();
  await h.answer('bible 42:3'); assert.equal(done, false, 'not with the text alone');
  await h.answer('data 42:3'); await p; assert.equal(done, true);
});

test('switch on, notes answer first: they are drawn with the text, as before (no lock window)', async () => {
  const h = harness(BRANCH, { on: true });
  const p = h.ctx.load(); await h.tick();
  await h.answer('data 42:3'); assert.ok(!h.log.some((l) => l.startsWith('text')), 'the text is not drawn before it answered');
  await h.answer('bible 42:3'); await p;
  assert.ok(h.log.includes('text 42:3 (notes 42:3)')); assert.equal(h.ctx.locked(), false);
});

test('MUST HOLD: a chapter switch during a slow note read never shows notes or ink of another chapter (either answer order)', async () => {
  for (const lateFirst of [true, false]) {
    const h = harness(BRANCH, { on: true });
    const a = h.go(42, 3); await h.tick();
    await h.answer('bible 42:3');                                   // John 3's verses are up, its notes are slow
    const b = h.go(42, 4); await h.tick();                          // the reader turns to John 4
    if (lateFirst) { await h.answer('data 42:3'); await h.answer('bible 42:4'); await h.answer('data 42:4'); }
    else { await h.answer('bible 42:4'); await h.answer('data 42:4'); await h.answer('data 42:3'); }
    assert.equal(await a, false, 'the old load reports itself superseded');
    await b;
    const shown = h.log.filter((l) => /^(ink|dots|marks) /.test(l) && l !== 'ink []');
    assert.ok(!shown.some((l) => l.includes('42:3')), `nothing of John 3's notes or ink is drawn (${shown})`);
    assert.ok(shown.includes('ink ["ink-of-42:4"]') && shown.includes('dots 42:4'), `John 4's are (${shown})`);
    assert.equal(h.ctx.ANN.ch, '42:4', 'ANN holds the chapter on screen');
    assert.equal(h.ctx.locked(), false);
  }
});

test('switch on: a text that times out still loads this chapter\'s ink, as before; the error is shown', async () => {
  const h = harness(BRANCH, { on: true });
  h.ctx.setTimeout = (fn, ms) => (ms >= 10000 ? (fn(), 0) : setTimeout(fn, ms));   // the text's 10 s limit runs out at once
  const p = h.ctx.load(); await h.tick();
  assert.ok(h.log.includes('text-failed'), `the "could not load" line (${h.log})`);
  await h.answer('data 42:3'); await p;
  assert.ok(h.log.includes('ink ["ink-of-42:3"]'));
});

test('CONTROL, switch off: the same requests in the same order, and the same drawing, as origin/main\'s load()', { skip: skipIf(!BASE, 'no-git-history', 'a tarball: the control is skipped') }, async () => {
  const run = async (src, opts) => {
    const h = harness(src, opts);
    const p = h.ctx.load(); await h.tick(); await h.answer('data 42:3'); await h.answer('bible 42:3'); await p;
    const q = h.go(42, 4); await h.tick(); await h.answer('data 42:4'); await h.answer('bible 42:4'); await q;
    return h.log.filter((l) => l !== 'ask');
  };
  const off = await run(BRANCH, { on: false });
  assert.deepEqual(reqs(off), ['req data 42:3', 'req bible 42:3', 'req data 42:4', 'req bible 42:4'], 'notes first, then the text');
  assert.ok(off.indexOf('text 42:3 (notes 42:3)') > off.indexOf('ink ["ink-of-42:3"]'), 'the text only after the notes, as today');
  if (BASE && !BASE_HAS_P3) assert.deepEqual(off, await run(BASE, { on: false }), 'identical to origin/main, step for step');
  const h = harness(BRANCH, { on: false }); const p = h.ctx.load(); await h.tick(); assert.equal(h.ctx.locked(), false, 'switch off never locks'); await h.answer('data 42:3'); await h.answer('bible 42:3'); await p;
});

test('the ask: on only when the shell says so; a refusal, a throw or no answer within ASK_MS keeps today\'s order', async () => {
  for (const [reply, want, why] of [[async () => ({ ok: true, bible: true }), true, 'on'], [async () => ({ ok: true, bible: false }), false, 'off'],
    [async () => ({ ok: false, code: 'bad-request', error: 'unknown' }), false, 'an older shell that does not know the kind'], [async () => { throw new Error('x'); }, false, 'a throw']]) {
    const B = component(); assert.equal(await B.on(reply), want, why);
  }
  const clock = fakeClock(), C = component(clock);
  let v = 'pending'; C.on(() => new Promise(() => {})).then((x) => { v = x; });
  await Promise.resolve(); clock.advance(C.ASK_MS - 1); await Promise.resolve(); assert.equal(v, 'pending');
  clock.advance(1); for (let i = 0; i < 4; i++) await Promise.resolve(); assert.equal(v, false, 'no answer: today\'s order');
});

test('after the first answer the ask returns at once (no await before loadAnn) and refreshes for the next load', async () => {
  const B = component(); let on = true, asks = 0;
  const ask = async () => { asks++; return { ok: true, bible: on }; };
  const p = B.on(ask); assert.equal(typeof p.then, 'function', 'the first load waits'); assert.equal(await p, true);
  assert.equal(B.on(ask), true, 'then a boolean, at once');
  on = false; await new Promise((r) => setTimeout(r, 0));
  assert.equal(B.on(ask), false, 'a change applies from the load after the one that saw it');
  await new Promise((r) => setTimeout(r, 0)); assert.equal(asks, 3, 'one ask per load');
});

test('the pen watcher says why only for a Pencil while locked', () => {
  const B = component(); let fn = null, said = 0, locked = true;
  B.watchPen({ addEventListener: (t, f, o) => { assert.equal(t, 'pointerdown'); assert.equal(o.capture, true); fn = f; } }, () => locked, () => { said++; });
  fn({ pointerType: 'touch' }); fn({ pointerType: 'pen' }); locked = false; fn({ pointerType: 'pen' });
  assert.equal(said, 1);
});

test('the shell answers the app\'s ask from its own memory: off until the node says on', () => {
  const SRC = read('web/cache-first.js');
  // eslint-disable-next-line no-new-func
  const M = new Function(`${SRC.slice(0, SRC.indexOf('const PACacheFirst=makeCacheFirst('))}\nreturn { makeCacheFirst, CF_FLAGS_KIND };`)();
  const mem = new Map();
  const cf = M.makeCacheFirst({ recall: (k) => mem.get(k) ?? null, remember: (k, v) => mem.set(k, v), post() {}, ask: async () => null, standalone: () => false, storage: null, session: null, setTimeout, clearTimeout });
  assert.deepEqual(cf.flags(), { ok: true, bible: false, loadingMs: 0 }, 'before the node answered: the OFF values (the Loading line at once)');
  cf.take({ bible_verses_first: true, bible_loading_ms: 400 }); assert.deepEqual(cf.flags(), { ok: true, bible: true, loadingMs: 400 });
  cf.take({ bible_verses_first: false }); assert.deepEqual(cf.flags(), { ok: true, bible: false, loadingMs: 0 });
  assert.equal(cf.FLAGS_KIND, component().KIND, 'one kind: web/cache-first.js == web/bible-first.inline.html (R3)');
});

test('pins: the three Bible copies carry the marker and the lock on every write path; the shell answers before the sign-in gate', () => {
  for (const f of BIBLES) {
    const s = read(f);
    assert.equal(s.split('<!--PA_BIBLE_PASSAGE_UI-->\n<!--PA_BIBLE_FIRST_UI-->\n').length, 2, `${f}: the marker`);
    assert.match(s, /function selectVerse\(n,el\)\{\n  if\(notesWait\(\)\) return notesWaitSay\(\);/, `${f}: no verse is picked while locked`);
    assert.match(s, /function longPressVerse\(n,el\)\{\n  _lpFired=true;[^\n]*\n  if\(notesWait\(\)\) return notesWaitSay\(\);/, `${f}: a long-press picks no verse and asks nothing while locked (its click is still swallowed)`);
    assert.match(s, /async function askAI\(opts\)\{\n  if\(notesWait\(\)\) return notesWaitSay\(\);/, `${f}: no chat opens on the still-empty ANN.chat (a new thread would never be linked)`);
    assert.match(s, /async function openPanel\(pane,forceKey,forceTitle,rowId,at\)\{\n  if\(notesWait\(\)\) return notesWaitSay\(\);/, `${f}: no note pad opens on the still-empty ANN.draws`);
    assert.match(s, /async function saveAnn\(\)\{ if\(ANN_LOADING\)\{ notesWaitSay\(\); return \{ok:false/, `${f}: the chapter save refuses for the whole notes read`);
    assert.match(s, /set:async\(next\)=>\{ if\(ANN_LOADING\|\|ANN_BLOCKED\) return saveAnn\(\); ANN\.marks=next;/, `${f}: a mark is refused before ANN changes`);
    assert.match(s, /enabled:\(\)=>!ANN_BLOCKED&&!ANN_LOADING,/, `${f}: the ink layer takes no stroke while the notes load`);
    assert.match(s, /PABibleFirst\.watchPen\(document\.getElementById\('verses'\),notesWait,notesWaitSay\);/, `${f}: and says why`);
    assert.match(s, /  const g=\+\+_loadSeq;\n  let first=PABibleFirst\.on\(paFlags\);[^\n]*\n  if\(_rhBoot\)\{ first=await first; PABibleFirst\.loadingLater\([^\n]*; await restoreReading\(g\); \}[^\n]*\n  if\(g!==_loadSeq\) return false;[^\n]*\n  if\(typeof first!=='boolean'\)\{ first=await first; if\(g!==_loadSeq\) return false; \}\n  const b0=bookIdx, c0=chapter;/, `${f}: asked beside the boot's history read, before the location's UI changes; awaited only before any answer`);
  }
  assert.equal(read(BIBLES[0]), read(BIBLES[1]), 'the shelf copy == the owner copy');
  const shell = read('web/index.html');
  const at = shell.indexOf('if(m.kind===PACacheFirst.FLAGS_KIND) return reply({...PACacheFirst.flags(),...bibleOwnPlace(fr)});');
  assert.ok(at > 0 && at < shell.indexOf('PABootFirst.gate(fr)&&'), 'answered before the sign-in gate: an early app is not held');
});

// Nightly 2026-12-17: saveAnn() refused only while notesWait() (the verses DRAWN, their notes out). From the start of the
// notes read until the text is drawn, and for the whole read with the switch off, ANN is already empty and a save wrote
// that empty chapter over the notes. The real saveAnn of each copy, in each state of one chapter load.
test('MUST HOLD: saveAnn writes nothing for the whole notes read, verses drawn or not, and writes once the notes are in', async () => {
  for (const f of BIBLES) {
    const s = read(f), a = s.indexOf('async function saveAnn(){'), b = s.indexOf('\n', s.indexOf('return saveAnnAt(ANN_PATH', a)) + 1;
    const w = s.indexOf('const notesWait='), lock = s.slice(w, s.indexOf('\n', s.indexOf('const notesWaitSay=', w)) + 1);
    const writes = [], said = [];
    const ctx = { ANN: { notes: {} }, ANN_PATH: 'notes/43-4.json', ANN_LOADING: true, _vfAt: 0, _loadSeq: 1, PABibleFirst: component(),
      annNotice: (m, kind, k) => said.push(k), saveAnnAt: async (p, body) => { writes.push([p, body]); return { ok: true }; } };
    vm.createContext(ctx);
    vm.runInContext(s.slice(a, b) + lock + ';globalThis.saveAnn=saveAnn;', ctx);
    for (const [vfAt, what] of [[0, 'the text is out too (and every load with the switch off)'], [1, 'the verses are drawn']]) {
      ctx._vfAt = vfAt;
      const r = await ctx.saveAnn();
      assert.equal(r.ok, false, `${f}: refused while the notes are out and ${what}`); assert.equal(r.error, ctx.PABibleFirst.TXT.wait);
      assert.deepEqual(writes, [], `${f}: nothing written while ${what}`);
    }
    assert.deepEqual(said, [ctx.PABibleFirst.WAIT_KEY, ctx.PABibleFirst.WAIT_KEY], `${f}: each refusal says why`);
    ctx.ANN_LOADING = false; ctx.ANN = { notes: { v1: 'x' } };
    assert.equal((await ctx.saveAnn()).ok, true); assert.deepEqual(writes, [['notes/43-4.json', '{"notes":{"v1":"x"}}']], `${f}: CONTROL, the notes are in: written`);
    assert.match(s, /\n  \}finally\{ if\(s===_annSeq\)\{ ANN_LOADING=false;\n    paNoticeOk\(PABibleFirst\.WAIT_KEY\); \} \}/, `${f}: the line goes when the read ends, whoever started it and however it ended (test/bible-ann-load-throw.test.mjs)`);
  }
});

// CI run 49873365685 (v5.73.0): with the verses drawn before their notes, a browser test that waited only for the verses
// cleared INK while the notes were still out; the notes then landed an earlier test's stroke (2 groups, not 1). Every
// "the Bible is ready" wait in test/ must also wait for the notes (!ANN_LOADING). bible-first-e2e measures the wait itself.
// Known limits: a text scan of one shape (a verse count compared with >), not every way a test could wait.
test('every Bible ready wait in the browser tests also waits for the verse notes (!ANN_LOADING)', () => {
  const dir = path.join(ROOT, 'test'), hits = [], re = /\.verse'\)\.length > \d/;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.mjs') && !n.startsWith('bible-first'))) {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => { if (re.test(line) && !line.includes('!ANN_LOADING')) hits.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(hits, [], 'add && !ANN_LOADING to these waits');
  assert.ok(re.test("document.querySelectorAll('.verse').length > 5"), 'CONTROL: the scan matches the old shape');
});
