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
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { S, node, context, loads, footerBuild, buildBy, lineOn, why, setVisible, shell, openIn } from './helpers-stale-build.mjs';

const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const SETTLE_MS = 4000;   // past the check's own waits (the app's busy answer 500 ms, the shell's ready limit is not reached: no reload)
// A 1x1 PNG (generated): the picture the reader attaches.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let N;

before(async () => { if (skip) return; N = await node({}, ['bible', 'notes', 'tasks']); S.browser = await chromium.launch(); });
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
