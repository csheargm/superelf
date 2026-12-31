// The two busy gaps of the GPT review of v5.85.2 (G6, G7; test/busy-gaps.test.mjs has the rules) in a REAL browser: the
// real web.mjs on a throwaway root behind a shaping proxy, the real worker, the shipped Tasks app, generated data only.
// A return to the page is played as test/stale-build-e2e.test.mjs plays it (helpers-stale-build.mjs). PA_E2E_ENGINE=webkit
// runs it in iPad Safari's engine.
// USER FLOWS (NEW = fails before the fix: the page reloaded by itself and the work was gone):
//  a. NEW Tasks: a task added while the node answers its save with a 500, the page hidden and shown with a newer build on
//         the node: no reload, the "Update ready" line, the task still on screen; the node back, the next task saves both;
//         then (R14 control) a return with nothing unsaved does reload by itself.
//  b. NEW the shell's composer with a picture attached and no text, the same hide and show: no reload, the line, the
//         picture still attached; (R14 control) the chip removed, the next return reloads by itself.
// The save backstop (ADR 0068 item 10: the shell's broker records every app data write; no code in any app):
//  c. NEW Diabetes (its own save helper, no watcher): a reading the node fails to save, the same hide and show: no reload,
//         the line, the reading on screen; the node back and the next reading saved: idle, and a quiet return reloads.
//  d. NEW the Bible: a verse mark the node fails to save (its retry ladder fails too): the same; the next mark saved: idle.
//  e. a derived write that fails (Tasks' home-tile value, face.json, its own writeFace()): nothing of the user's is on the
//         page only, so it holds nothing: a quiet return reloads (never a page stuck busy).
//  f. Tasks closed after a failed save (← Home): the closed page holds nothing once it is gone; a return reloads.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { S, node, context, loads, footerBuild, buildBy, lineOn, why, setVisible, shell, openIn, BIBLE_READY, notesText } from './helpers-stale-build.mjs';

const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const SETTLE_MS = 4000;   // past the check's own waits (the app's busy answer 500 ms, the shell's ready limit is not reached: no reload)
// A 1x1 PNG (generated): the picture the reader attaches.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let N;

before(async () => { if (skip) return; N = await node({}, ['bible', 'notes', 'tasks', 'diabetes']); S.browser = await chromium.launch(); });
after(async () => { if (S.browser) await S.browser.close(); if (N) await N.close(); });

const TASKS_READY = () => typeof addTask === 'function' && !document.getElementById('add-input').disabled;   // eslint-disable-line no-undef
const tasksOnNode = () => { try { return fs.readFileSync(path.join(N.root, 'workspace', 'data', 'tasks', 'tasks.md'), 'utf8'); } catch { return ''; } };
async function addTaskIn(f, text) { await f.locator('#add-input').fill(text); await f.locator('#add-btn').click(); }

test('a. NEW Tasks: a save the node fails keeps the page busy over a return with a newer build; the edit stays and reaches the node later', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await openIn(p, 'tasks', TASKS_READY);
  await f.evaluate(() => { window.__samePage = true; });
  N.proxy.rule = (u, m) => (m === 'POST' && u.startsWith('/api/save-data') ? { status: 500, body: { error: 'disk on fire' } } : 0);
  await addTaskIn(f, 'Buy milk');
  await f.waitForFunction(() => /未保存|not saved|失败|failed|error/i.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  assert.doesNotMatch(tasksOnNode(), /Buy milk/, 'the save really failed (R14)');
  const n0 = await loads(p), from = await footerBuild(p);
  await setVisible(p, false); await N.deploy('7'); await setVisible(p, true);
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 20000 }).catch(() => null);
  await p.waitForTimeout(SETTLE_MS);
  console.log(`# ${ENG} a: loads ${await loads(p)} (was ${n0}); why ${await why(p)}; line ${await lineOn(p)}; status "${await f.evaluate(() => document.getElementById('status').textContent).catch(() => '?')}"`);
  assert.equal(await loads(p), n0, 'no reload by itself: the edit is only on this page');
  assert.equal(await footerBuild(p), from);
  assert.equal(await lineOn(p), true, 'the "Update ready" line offers the new build');
  // why(p) is not asserted: a poll after the return overwrites it with 'moment' (a poll never reloads); the log shows it.
  assert.equal(await f.evaluate(() => window.__samePage && /Buy milk/.test(document.getElementById('root').textContent)).catch(() => false), true, 'the same page, the task on screen');
  N.proxy.rule = () => 0;   // the node is back
  await addTaskIn(f, 'Pay rent');
  for (let i = 0; i < 60 && !/Pay rent/.test(tasksOnNode()); i++) await p.waitForTimeout(250);
  assert.match(tasksOnNode(), /Buy milk[\s\S]*Pay rent/, 'both tasks reached the node');
  await f.evaluate(() => document.activeElement && document.activeElement.blur());
  await setVisible(p, false); await setVisible(p, true);   // R14 control: nothing unsaved now
  const b = await buildBy(p, '7', 20000);
  console.log(`# ${ENG} a control: the build after a quiet return ${b}`);
  assert.match(b, /^7777777/, 'with nothing unsaved the same return reloads by itself: busy was the reason above');
  await ctx.close();
});

test('b. NEW the shell composer with a picture and no text: a return with a newer build does not reload; the picture stays', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  await p.setInputFiles('#filein-photo', { name: 'pic.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForFunction(() => attachments.length === 1 && document.querySelector('#chips .chip'), null, { timeout: 20000 });   // eslint-disable-line no-undef
  assert.equal(await p.evaluate(() => document.querySelector('#box').value), '', 'no typed text (R14: the text check alone would say idle)');
  const n0 = await loads(p), from = await footerBuild(p);
  await setVisible(p, false); await N.deploy('8'); await setVisible(p, true);
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 20000 }).catch(() => null);
  await p.waitForTimeout(SETTLE_MS);
  console.log(`# ${ENG} b: loads ${await loads(p)} (was ${n0}); why ${await why(p)}; line ${await lineOn(p)}`);
  assert.equal(await loads(p), n0, 'no reload by itself under an attached picture');
  assert.equal(await footerBuild(p), from);
  assert.equal(await lineOn(p), true, 'the line offers the new build');
  assert.equal(await p.evaluate(() => attachments.length === 1 && !!document.querySelector('#chips .chip')), true, 'the picture is still attached');   // eslint-disable-line no-undef
  await p.evaluate(() => removeChip(0));   // eslint-disable-line no-undef -- the chip's ×, as its onclick calls it
  await setVisible(p, false); await setVisible(p, true);   // R14 control: the composer empty now
  const b = await buildBy(p, '8', 20000);
  console.log(`# ${ENG} b control: the build after a quiet return ${b}`);
  assert.match(b, /^8888888/, 'with the composer empty the same return reloads by itself');
  await ctx.close();
});

// ── The save backstop (c to f) ──
const FAIL_SAVES = (u, m) => (m === 'POST' && u.startsWith('/api/save-') ? { status: 500, body: { error: 'disk on fire' } } : 0);
const unsavedIn = (p) => p.evaluate(() => appFrameUnsaved());   // eslint-disable-line no-undef -- the shell's record (web/app-frame.js)
// The record's paths, for a failure message: which save is still out or failed.
const savesIn = (p) => p.evaluate(() => { const r = appFrameRecs.get(document.getElementById('fr')); return JSON.stringify(r && r.saves ? [...r.saves] : []); });   // eslint-disable-line no-undef
// The return with a newer build on the node, while the page holds an edit: no reload, the line, the edit on screen.
async function returnKeeps(p, f, c, label, onScreen) {
  const n0 = await loads(p), from = await footerBuild(p);
  await setVisible(p, false); await N.deploy(c); await setVisible(p, true);
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 20000 }).catch(() => null);
  await p.waitForTimeout(SETTLE_MS);
  console.log(`# ${ENG} ${label}: loads ${await loads(p)} (was ${n0}); why ${await why(p)}; line ${await lineOn(p)}; unsaved ${await unsavedIn(p)}`);
  assert.equal(await loads(p), n0, `${label}: no reload by itself: the edit is only on this page`);
  assert.equal(await footerBuild(p), from);
  assert.equal(await lineOn(p), true, `${label}: the "Update ready" line offers the new build`);
  assert.equal(await f.evaluate(onScreen).catch(() => false), true, `${label}: the same page, the edit on screen`);
}
// A quiet return (nothing unsaved): the page reloads itself to build c.
async function quietReturnReloads(p, c, label) {
  await setVisible(p, false); await setVisible(p, true);
  const b = await buildBy(p, c, 20000);
  console.log(`# ${ENG} ${label}: the build after a quiet return ${b}`);
  assert.ok(b.startsWith(c.repeat(7)), `${label}: with nothing unsaved the return reloads by itself`);
}
const onDisk = (rel) => { try { return fs.readFileSync(path.join(N.root, 'workspace', 'data', rel), 'utf8'); } catch { return ''; } };

const DIABETES_READY = () => typeof storeWrite === 'function' && !!document.getElementById('addBtn');   // eslint-disable-line no-undef
test('c. NEW Diabetes: a reading the node fails to save keeps the page busy over a return; saved later, a quiet return reloads', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await openIn(p, 'diabetes', DIABETES_READY);
  await f.evaluate(() => { window.__samePage = true; });
  const add = async (v) => { await f.locator('#inVal').fill(String(v)); await f.locator('#addBtn').click(); };
  N.proxy.rule = FAIL_SAVES;
  await add(123);
  await f.waitForFunction(() => /未保存|Not saved/.test(document.getElementById('storeMsg').textContent), null, { timeout: 15000 });
  assert.doesNotMatch(onDisk('diabetes/readings.json'), /123/, 'the save really failed (R14)');
  await f.evaluate(() => document.activeElement && document.activeElement.blur());   // the box's own text is not what holds it
  assert.equal(await f.evaluate(() => PABusy.busy()), false, 'R14: the page itself says idle (what the reload trusted before)');   // eslint-disable-line no-undef
  await returnKeeps(p, f, '9', 'c', () => window.__samePage && /123/.test(document.getElementById('histList').textContent));
  N.proxy.rule = () => 0;
  await add(140);
  await f.waitForFunction(() => document.getElementById('storeMsg').textContent === '', null, { timeout: 15000 });
  assert.deepEqual(JSON.parse(onDisk('diabetes/readings.json')).readings.map((r) => r.val).sort(), [123, 140], 'both readings reached the node');
  await f.evaluate(() => document.activeElement && document.activeElement.blur());
  assert.equal(await unsavedIn(p), false, 'saved: not busy');
  await quietReturnReloads(p, '9', 'c control');
  await ctx.close();
});

test('d. NEW the Bible: a verse mark the node fails to save keeps the page busy over a return; the next mark saved, a quiet return reloads', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await openIn(p, 'bible', BIBLE_READY);
  await f.evaluate(() => { window.__samePage = true; });
  const mark = (n) => f.evaluate((v) => VM.apply({ verses: [v], kind: 'hl', color: 'yellow' }), n);   // eslint-disable-line no-undef -- the sheet's own act (web/verse-marks.inline.html)
  // The chapter opened is recorded in reading.json (PAReadingHistory) once it is read. Waited for first: that write is
  // counted too (a failed one holds the page until the next chapter's record lands, tried here on the test machine), and
  // this case is about the mark.
  for (let i = 0; i < 60 && !onDisk('bible/reading.json'); i++) await p.waitForTimeout(250);
  assert.ok(onDisk('bible/reading.json'), 'the reading history was written before the failure (R14: the mark is what fails)');
  await p.waitForFunction(() => !appFrameUnsaved(), null, { timeout: 15000 });   // eslint-disable-line no-undef
  N.proxy.rule = FAIL_SAVES;
  await mark(1);
  await f.waitForFunction(() => document.querySelector('#pa-notice.on'), null, { timeout: 15000 });
  assert.doesNotMatch(notesText(N.bibleNotes), /"hl"/, 'the save really failed (R14)');
  await returnKeeps(p, f, 'd', 'd', () => window.__samePage && document.querySelectorAll('#verses mark.pvm').length > 0);
  N.proxy.rule = () => 0;
  await mark(2);
  for (let i = 0; i < 60 && (await unsavedIn(p)); i++) await p.waitForTimeout(250);
  assert.match(notesText(N.bibleNotes), /"hl"[\s\S]*"hl"|"v1"[\s\S]*"v2"/, 'both marks reached the node');
  assert.equal(await unsavedIn(p), false, `saved: not busy (${await savesIn(p)})`);
  await quietReturnReloads(p, 'd', 'd control');
  await ctx.close();
});

test('e. a derived write that fails (Tasks\' home-tile value) holds nothing: a quiet return reloads', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  // Tasks enables Add before its startup tile save finishes. Keep that save
  // in flight long enough to expose a second write queued behind the first.
  N.proxy.rule = (u,m) => m==='POST' && u.startsWith('/api/save-data') ? 450 : 0;
  const f = await openIn(p, 'tasks', TASKS_READY);
  await f.waitForFunction(() => !Object.keys(_waiting).length); // eslint-disable-line no-undef
  N.proxy.rule = FAIL_SAVES;
  const r = await f.evaluate(() => paSaveData('face.json', { value: '1', ts: Date.now() }));   // eslint-disable-line no-undef -- writeFace()'s own write, awaited here
  assert.equal(r.ok, false, 'the node failed it (R14)');
  N.proxy.rule = () => 0;
  assert.equal(await unsavedIn(p), false, 'a derived value is not the user\'s edit');
  await N.deploy('b'); await quietReturnReloads(p, 'b', 'e');
  await ctx.close();
});

test('f. Tasks closed after a failed save: the closed page holds nothing once it is gone; a return reloads', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await openIn(p, 'tasks', TASKS_READY);
  N.proxy.rule = FAIL_SAVES;
  await addTaskIn(f, 'Closed unsaved');
  await f.waitForFunction(() => /未保存|not saved|失败|failed|error/i.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  assert.equal(await unsavedIn(p), true, 'busy while the app is open (R14)');
  await p.evaluate(() => goHome());   // eslint-disable-line no-undef -- ← Home
  await p.waitForFunction(() => appFramesHeld.size === 0, null, { timeout: 30000 });   // eslint-disable-line no-undef -- held for its last save, then gone
  assert.equal(await unsavedIn(p), false);
  N.proxy.rule = () => 0;
  await N.deploy('c'); await quietReturnReloads(p, 'c', 'f');
  await ctx.close();
});

