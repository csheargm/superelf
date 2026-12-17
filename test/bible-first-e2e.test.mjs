// 经文先显示 · The Bible draws a chapter's text before its verse notes, in a REAL browser (ADR 0060 P3,
// web/bible-first.inline.html). Throwaway nodes with generated notes only, behind the shaping proxy
// (test/helpers-shape-proxy.mjs). Each case warms the device first (one open on a fast link: the chapter is in the
// worker's Bible cache, and one Pencil stroke is saved on John 3), then relaunches the shell; the Bible opens by itself.
// John 3's file also links verse 3 to a saved Ask AI thread (THREAD), so a thread started during the wait would be seen.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS (switch on):
//  1. John 3's notes +3 s: the verses are on screen long before the notes. Meanwhile they are locked: a Pencil stroke
//     takes no ink (nothing drawn, so nothing drawn is lost), a tap or a long-press picks no verse, Ask AI and Note open
//     nothing and no chat request goes out, and one line says why; nothing is written. Then the note's dot and the
//     saved ink of John 3 appear, verse 3 keeps its thread, and a stroke saves beside the note.
//  2. MUST HOLD: the reader turns to John 4 while John 3's notes are still out. When they answer, nothing of John 3
//     (dot, mark or ink) shows on John 4, and a stroke on John 4 saves into John 4 only.
//  4. MUST HOLD (nightly 2026-12-17), switch on AND off: the reader turns to John 4 and BOTH its text and its notes are
//     still out (no verse drawn yet). A chat reply that names its thread then (the app's setConvoId, as PAChat calls
//     it) is refused with the line that says why; John 4's note and thread on the node are untouched.
//  3. The notes read hangs: the verses show at once; after the read limit the chapter says its notes are unreadable
//     and writes stay blocked; nothing is written.
// CONTROLS on a node with the switch off (offline.bible_verses_first = false): the verses wait for the notes (1, 3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SLOW_MS = 3000;   // the notes' extra wait: well above a cached chapter's text (tens of ms) plus case 1's checks inside it (a 750 ms hold; done by 1.35-1.4 s after launch, measured on the mini in both engines); short enough to keep a case brief
const READ_MS = 4500;   // the node's read limit here (offline.read_timeout_ms): above SLOW_MS (a held read must still answer), low enough that the hang case ends in seconds
const MARK = 'BIBLE-FIRST-MARK-3316';
const THREAD = 'bible-first-thread-3316';   // verse 3's saved Ask AI thread (a long-press during the wait must not replace it)
const COMP = fs.readFileSync(path.join(ROOT, 'web', 'bible-first.inline.html'), 'utf8');
const WAIT_ZH = /wait:'([^']+?) · /.exec(COMP)[1];   // a 中文 device (E2E_LOCALE) shows the Chinese side
const UNREADABLE_ZH = '本章笔记无法读取';
const notesOf = (ch) => (u) => u.includes(`/notes/43-${ch}.json`);

async function launchNode(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { bible_prefetch: false, read_timeout_ms: READ_MS, ...offline } } });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const app = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'bible', f), path.join(app, f));
  const d = path.join(root, 'workspace', 'data', 'bible'); fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  const file = (ch) => path.join(d, 'notes', `43-${ch}.json`);
  const reset = () => {
    for (const ch of [3, 4]) if (fs.existsSync(file(ch))) fs.renameSync(file(ch), path.join(root, `old-${ch}-${Date.now()}.json`));
    fs.writeFileSync(file(3), JSON.stringify({ notes: { v16: MARK }, draws: {}, chat: { v3: THREAD } }));
    fs.writeFileSync(path.join(d, 'reading.json'), JSON.stringify({ v: 1, last: { b: 42, c: 3, at: Date.now() }, history: [{ b: 42, c: 3, at: Date.now() }] }));
  };
  reset();
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  const disk = (ch) => (fs.existsSync(file(ch)) ? JSON.parse(fs.readFileSync(file(ch), 'utf8')) : null);
  const inkN = (ch) => { const j = disk(ch); return j && j.ink ? Object.values(j.ink).reduce((n, g) => n + (Array.isArray(g) ? g.length : 1), 0) : 0; };
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, disk, inkN, reset, put: (ch, o) => fs.writeFileSync(file(ch), JSON.stringify(o)), mtime: (ch) => fs.statSync(file(ch)).mtimeMs };
}

let browser; const N = {};
before(async () => { if (skip) return; N.on = await launchNode({}); N.off = await launchNode({ bible_verses_first: false }); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); for (const n of Object.values(N)) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

const frameOf = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/bible/') || f.url() === 'about:srcdoc')) || null;
const state = (f) => f.evaluate(() => ({
  verses: document.querySelectorAll('#verses .verse').length, at: typeof VERSES_AT === 'string' ? VERSES_AT : '',   // eslint-disable-line no-undef
  loading: typeof ANN_LOADING === 'boolean' ? ANN_LOADING : null, path: typeof ANN_PATH === 'string' ? ANN_PATH : '',   // eslint-disable-line no-undef
  dots: document.querySelectorAll('#verses .ndot').length, ink: typeof INK === 'object' ? INK.groups().length : -1,   // eslint-disable-line no-undef
  selected: document.querySelectorAll('#verses .verse.selected').length, notice: (document.getElementById('pa-notice') || {}).textContent || '',
  blocked: typeof ANN_BLOCKED === 'string' ? ANN_BLOCKED : '' })).catch(() => null);   // eslint-disable-line no-undef
async function until(p, pred, ms, what) {
  const t0 = Date.now();
  for (;;) { const f = frameOf(p), s = f && await state(f); if (s && pred(s)) return { s, f, ms: Date.now() - t0 }; if (Date.now() - t0 > ms) throw new Error(`${what}: not by ${ms} ms (last ${JSON.stringify(s)})`); await p.waitForTimeout(20); }
}
const ctxOf = async () => { const c = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN); return c; };
// A Pencil stroke across the k-th verse's English line; → whether the ink layer took it.
const stroke = (f, k = 0) => f.evaluate(async (i) => {
  const before = INK.groups().length;   // eslint-disable-line no-undef
  const v = document.querySelectorAll('#verses .verse .ven')[i], r = v.getBoundingClientRect(), y = r.top + r.height / 2;
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 40 + i, clientX: x, clientY: y, pressure: 0.6, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(ev('pointerdown', r.left + 4)); for (const x of [0.2, 0.3, 0.4]) { await new Promise((ok) => setTimeout(ok, 8)); v.dispatchEvent(ev('pointermove', r.left + r.width * x)); }
  v.dispatchEvent(ev('pointerup', r.left + r.width * 0.4)); await new Promise((ok) => setTimeout(ok, 30));
  return INK.groups().length > before; }, k);   // eslint-disable-line no-undef
const tapVerse = (f, k) => f.evaluate((i) => document.querySelectorAll('#verses .verse')[i].click(), k);
// A finger held on the k-th verse past the app's LONG_PRESS_MS (500), then lifted; the click that follows a real hold too.
const longPress = (f, k) => f.evaluate(async (i) => {
  const v = document.querySelectorAll('#verses .verse')[i], r = v.getBoundingClientRect(), x = r.left + 20, y = r.top + 6;
  const ev = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 77, clientX: x, clientY: y, isPrimary: true, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(ev('pointerdown')); await new Promise((ok) => setTimeout(ok, 750)); v.dispatchEvent(ev('pointerup')); v.click();
  await new Promise((ok) => setTimeout(ok, 50)); }, k);
// Whether a chat / a note pad is on screen: its rail pane expanded, or the full-screen one shown (a rail pad's isOpen() is always true).
const chatShown = (f) => f.evaluate(() => paneOpen('chat') || chatFsUp());   // eslint-disable-line no-undef
const padShown = (f) => f.evaluate(() => paneOpen('note') || (!rail && !!drawPad && drawPad.isOpen()));   // eslint-disable-line no-undef
const settle = async (n, pred, what) => { for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(pred(), what); };

// One open on a fast link: John 3's text is in the worker's Bible cache, and one stroke is saved on it. Then Home.
async function warm(n, ctx) {
  n.reset(); n.proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => { localStorage.setItem('pa_lastapp_on', '1'); openApp('owner', 'bible', 'bible'); });   // eslint-disable-line no-undef
  const { f } = await until(p, (s) => s.verses > 5 && s.loading === false && s.dots >= 1, 30000, 'warm open');
  assert.equal(await stroke(f, 0), true, 'CONTROL: the pen writes once the notes are in');
  await settle(n, () => n.inkN(3) === 1, 'CONTROL: the warm stroke is on the node');
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => null);
  await p.waitForTimeout(1500);   // the bundle hand-off and the cache writes settle
  await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // eslint-disable-line no-undef
  await p.waitForTimeout(300); await p.close();
}
async function launch(n, ctx, rule) { n.proxy.rule = rule; const p = await ctx.newPage(); const t0 = Date.now(); p.goto(n.url).catch(() => { /* a held answer is the case under test */ }); return { p, t0 }; }

test('notes +3 s: the verses come first and stay locked (no ink, no pick, the line says why, nothing written); then John 3\'s notes and ink, and the pen saves', { skip, timeout: 150000 }, async () => {
  const n = N.on, ctx = await ctxOf(); await warm(n, ctx);
  const m0 = n.mtime(3);
  const { p, t0 } = await launch(n, ctx, (u) => (notesOf(3)(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.verses > 5, 15000, 'the verses');
  const tVerses = Date.now() - t0;
  assert.equal(shown.s.loading, true, `the notes are still out when the verses show (${tVerses} ms)`);
  assert.ok(tVerses < SLOW_MS, `verses before the notes could answer (${tVerses} ms < ${SLOW_MS} ms)`);
  assert.equal(shown.s.dots, 0); assert.equal(shown.s.ink, 0, 'no ink of any chapter before the notes land');
  const seen0 = n.proxy.log.seen.length;
  await longPress(shown.f, 2);   // verse 3, which has THREAD. Before the stroke: a finger within 600 ms of the Pencil is a palm
  await p.waitForTimeout(100);
  assert.equal((await state(shown.f)).selected, 0, 'a long-press picks no verse');
  assert.equal(await chatShown(shown.f), false, 'and opens no chat');
  await shown.f.evaluate(() => document.getElementById('top-ai').click()); await p.waitForTimeout(100);
  assert.equal(await chatShown(shown.f), false, 'Ask AI opens no chat on the empty notes');
  await shown.f.evaluate(() => document.getElementById('top-note').click()); await p.waitForTimeout(100);
  assert.equal(await padShown(shown.f), false, 'Note opens no pad on the empty notes');
  assert.equal(await stroke(shown.f, 1), false, 'the pen takes no ink while the notes load');
  await tapVerse(shown.f, 2);
  const locked = await state(shown.f);
  assert.equal(locked.loading, true, 'the stroke and the tap were inside the wait');
  assert.equal(locked.selected, 0, 'a tap or a long-press picks no verse');
  assert.deepEqual(n.proxy.log.seen.slice(seen0).filter((u) => /\/api\/(chat|convo)/.test(u)), [], 'no chat request goes out');
  assert.ok(locked.notice.includes(WAIT_ZH), `the line says why (${locked.notice})`);
  console.log(`# verses at ${tVerses} ms, checks done at ${Date.now() - t0} ms, notes held ${SLOW_MS} ms`);
  const open = await until(p, (s) => s.loading === false && s.dots >= 1, SLOW_MS + 15000, 'the notes');
  assert.equal(open.s.ink, 1, 'John 3\'s saved stroke is drawn');
  assert.equal(open.s.notice.includes(WAIT_ZH), false, 'the line is gone');
  assert.equal(n.mtime(3), m0, 'nothing was written during the wait');
  assert.equal(await stroke(open.f, 1), true, 'now the pen writes');
  await settle(n, () => n.inkN(3) === 2, 'the new stroke reached the node');
  assert.equal(n.disk(3).notes.v16, MARK, 'beside the note, which is kept');
  assert.equal(n.disk(3).chat.v3, THREAD, 'verse 3 keeps its thread on the node');
  assert.equal(await open.f.evaluate(() => convoIdFor('v3')), THREAD, 'and in the app once the notes are in');   // eslint-disable-line no-undef
  await ctx.close();
});

test('CONTROL, switch off: with the notes +3 s the verses wait for them', { skip, timeout: 150000 }, async () => {
  const n = N.off, ctx = await ctxOf(); await warm(n, ctx);
  const { p, t0 } = await launch(n, ctx, (u) => (notesOf(3)(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.verses > 5, SLOW_MS + 15000, 'the verses');
  assert.ok(Date.now() - t0 >= SLOW_MS, 'not before the notes answered');
  assert.equal(shown.s.loading, false);
  await ctx.close();
});

test('MUST HOLD: a turn to John 4 while John 3\'s notes are out never shows John 3\'s notes or ink, and a stroke saves into John 4 only', { skip, timeout: 150000 }, async () => {
  const n = N.on, ctx = await ctxOf(); await warm(n, ctx);
  const late = SLOW_MS + 1000;
  const { p } = await launch(n, ctx, (u) => (notesOf(3)(u) ? late : 0));
  const a = await until(p, (s) => s.verses > 5 && s.at === '42.3', 15000, 'John 3');
  assert.equal(a.s.loading, true, 'John 3\'s notes are still out');
  await a.f.evaluate(() => goChapter(42, 4));   // eslint-disable-line no-undef
  const b = await until(p, (s) => s.at === '42.4' && s.loading === false, 15000, 'John 4');
  await p.waitForTimeout(late + 500);   // John 3's answer has come back by now
  const s = await state(b.f);
  assert.equal(s.at, '42.4'); assert.equal(s.path, 'notes/43-4.json');
  assert.equal(s.dots, 0, 'no dot of John 3'); assert.equal(s.ink, 0, 'no ink of John 3');
  assert.equal(await b.f.evaluate(() => document.querySelectorAll('#verses mark').length), 0, 'no mark of John 3');
  assert.equal(await stroke(b.f, 0), true);
  await settle(n, () => n.inkN(4) === 1, 'the stroke is in John 4');
  assert.equal(n.inkN(3), 1, 'John 3 keeps its one stroke'); assert.equal(n.disk(3).notes.v16, MARK, 'and its note');
  await ctx.close();
});

test('notes read hangs: the verses show at once; after the read limit the notes are unreadable, writes stay blocked, nothing is written', { skip, timeout: 150000 }, async () => {
  const n = N.on, ctx = await ctxOf(); await warm(n, ctx);
  const m0 = n.mtime(3);
  const { p, t0 } = await launch(n, ctx, (u) => (notesOf(3)(u) ? 'hang' : 0));
  await until(p, (s) => s.verses > 5, 15000, 'the verses');
  assert.ok(Date.now() - t0 < READ_MS, 'before the read limit');
  const failed = await until(p, (s) => s.loading === false && !!s.blocked, READ_MS + 20000, 'the read limit');
  assert.ok(failed.s.notice.includes(UNREADABLE_ZH), `it says the notes are unreadable (${failed.s.notice})`);
  assert.equal(await stroke(failed.f, 1), false, 'no ink on a chapter whose notes could not be read');
  await p.waitForTimeout(800);
  assert.equal(n.mtime(3), m0, 'nothing was written');
  await ctx.close();
});

test('CONTROL, switch off: with the notes read hung the verses wait for the read limit', { skip, timeout: 150000 }, async () => {
  const n = N.off, ctx = await ctxOf(); await warm(n, ctx);
  const { p, t0 } = await launch(n, ctx, (u) => (notesOf(3)(u) ? 'hang' : 0));
  await until(p, (s) => s.verses > 5, READ_MS + 20000, 'the verses');
  assert.ok(Date.now() - t0 >= READ_MS, 'only after the read limit');
  await ctx.close();
});

// Nightly 2026-12-17: saveAnn() refused only once the verses were DRAWN (notesWait). Before that, with the notes read
// already out and ANN empty, a save wrote the empty chapter over the notes on the node. With the switch off no load
// ever set the lock, so the whole notes read was open. The thread pointer is the write a user cannot be kept from: a
// reply streaming in an open chat names its thread whenever it lands.
const MARK4 = 'BIBLE-FIRST-MARK-J4', THREAD4 = 'bible-first-thread-j4';
for (const key of ['on', 'off']) test(`MUST HOLD, switch ${key}: a save asked while John 4's text and notes are both out writes nothing over the chapter`, { skip, timeout: 150000 }, async () => {
  const n = N[key], ctx = await ctxOf(); await warm(n, ctx);
  const { p } = await launch(n, ctx, () => 0);
  const a = await until(p, (s) => s.verses > 5 && s.at === '42.3' && s.loading === false, 30000, 'John 3');
  const saved = { notes: { v1: MARK4 }, draws: {}, chat: { v2: THREAD4 } };
  n.put(4, saved);
  n.proxy.rule = (u) => (notesOf(4)(u) || /\/api\/bible\?.*chapter=4\b/.test(u) ? SLOW_MS : 0);
  await a.f.evaluate(() => { goChapter(42, 4); });   // eslint-disable-line no-undef
  const w = await until(p, (s) => s.path === 'notes/43-4.json' && s.loading === true, 15000, 'John 4 asked');
  assert.equal(w.s.verses, 0, 'no verse of John 4 is drawn yet: the text is out too');
  const r = await w.f.evaluate(() => chatData.setConvoId('v5', 'thread-in-the-window'));   // eslint-disable-line no-undef
  const during = await state(w.f);
  assert.equal(during.loading, true, 'the save was asked inside the wait'); assert.equal(during.verses, 0);
  assert.equal(r && r.ok, false, 'the save is refused');
  assert.ok(during.notice.includes(WAIT_ZH), `and the line says why (${during.notice})`);
  const open = await until(p, (s) => s.at === '42.4' && s.verses > 5 && s.loading === false && s.dots >= 1, SLOW_MS + 20000, 'John 4 and its notes');
  await p.waitForTimeout(500);   // a write asked in the window would have reached the node by now
  assert.deepEqual(n.disk(4), saved, 'John 4 on the node is as it was: its note and its thread are kept');
  assert.equal(open.s.notice.includes(WAIT_ZH), false, 'the line is gone once the notes are in');
  assert.equal(await open.f.evaluate(() => convoIdFor('v2')), THREAD4, 'verse 2 keeps its thread in the app');   // eslint-disable-line no-undef
  assert.equal(await open.f.evaluate(() => convoIdFor('v5')), undefined, 'the refused pointer is not shown as kept');   // eslint-disable-line no-undef
  // CONTROL: the same save once the notes are in is written, beside the note.
  assert.equal((await open.f.evaluate(() => chatData.setConvoId('v5', 'thread-after'))).ok, true);   // eslint-disable-line no-undef
  await settle(n, () => (n.disk(4).chat || {}).v5 === 'thread-after', 'the pointer reached the node');
  assert.equal(n.disk(4).notes.v1, MARK4, 'and the note is still there'); assert.equal(n.disk(4).chat.v2, THREAD4);
  await ctx.close();
});
