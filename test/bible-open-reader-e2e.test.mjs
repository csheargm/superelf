// 圣经从本机打开 · The Bible opens from this device: the reading place, in a REAL browser (both engines, PA_E2E_ENGINE=webkit).
// The place is a mirror of this device's reading-history record, never moved by a text request or a boot; a LATER record
// from another device wins, unless the reader has started. Same rig as test/bible-open-device-e2e.test.mjs (warm: Romans 8
// read last; Romans 8, 9 and 12 in the worker's cache; one stroke on Romans 8). USER FLOWS:
//  i. a passage insert's text request for another chapter, then a relaunch: the chapter being read opens;
//  e2. another device reads Romans 12, an interrupted open here (reading.json unreadable), then an online open: Romans 12;
//  j. the reader starts (a Pencil held down on a verse, a wheel scroll, a key, a text selection) while that newer
//     reading.json is held: no jump; the stroke completes and is saved in the chapter shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READING, N, useRig, ctxOf, state, until, settle, placeOf, leave, warm, launch, skip } from './helpers-bible-open.mjs';

useRig();

test('i: a passage insert asks for Psalm 23\'s text, then a relaunch: the chapter being read (Romans 8) opens', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  const L = await launch(ctx, 0);
  const open = await until(L.p, (s) => s.at === '44.8' && s.loading === false, 30000, 'Romans 8');
  const where = (v) => v && [v.book, v.chapter];   // its time may move if this open is itself read for 4 s (the same chapter)
  const before = await placeOf(L.p);
  const r = await open.f.evaluate(() => paBible(19, 23));   // eslint-disable-line no-undef -- the request insertPassage makes
  assert.ok(r && r.ok && r.data.verses.length > 5, 'CONTROL: Psalm 23\'s text came');
  assert.deepEqual(where(await placeOf(L.p)), where(before), 'a text request leaves the place as it was');
  assert.deepEqual(where(before), [45, 8], 'CONTROL: the place is Romans 8');
  await leave(L.p);
  const M = await launch(ctx, 300);
  const again = await until(M.p, (s) => s.verses > 5, 20000, 'the relaunch');
  assert.equal(again.s.at, '44.8', `the chapter being read, never the inserted one (${JSON.stringify(again.s.seq)})`);
  await leave(M.p); await ctx.close();
});

test('e2: another device reads Romans 12; an interrupted open (reading.json unreadable) here; then an online open moves to Romans 12', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  N.reading(12, Date.now());   // the other device's record, AFTER this device's place
  const L = await launch(ctx, 300); const rule = N.proxy.rule; N.proxy.rule = (u) => (READING.test(u) ? 'drop' : rule(u));
  const off = await until(L.p, (s) => s.verses > 5 && s.loading === false, 20000, 'the interrupted open');
  await L.p.waitForTimeout(1500);
  assert.equal(off.s.at, '44.8', 'this device\'s place');
  const pl = await placeOf(L.p); await leave(L.p);
  const M = await launch(ctx, 300);
  const on = await until(M.p, (s) => s.at === '44.12' && s.verses > 5, 20000, 'Romans 12 from the newer record');
  await M.p.waitForTimeout(1000);
  assert.deepEqual((await state(on.f)).seq.map(([a]) => a), ['44.8', '44.12'], 'one move');
  console.log(`# e2: place after the interrupted open ${JSON.stringify(pl)}`);
  await leave(M.p); await ctx.close();
});

// j: the reader starts while the newer reading.json is held 3 s more. `act` is the start; `end` (optional) finishes it once
// reading.json has answered. Every case: Romans 8 stays.
const STARTS = {
  pen: { act: (f) => f.evaluate(() => { const v = document.querySelectorAll('#verses .verse .ven')[1], r = v.getBoundingClientRect(), y = r.top + r.height / 2;
    window.__pen = { v, y, x: r.left, w: r.width, before: INK.groups().length };   // eslint-disable-line no-undef
    v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 77, clientX: r.left + 4, clientY: y, pressure: 0.6, buttons: 1 })); }),
  end: (f) => f.evaluate(async () => { const P = window.__pen, ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 77, clientX: x, clientY: P.y, pressure: 0.6, buttons: t === 'pointerup' ? 0 : 1 });
    for (const x of [0.2, 0.3, 0.4]) { P.v.dispatchEvent(ev('pointermove', P.x + P.w * x)); await new Promise((ok) => setTimeout(ok, 8)); }
    P.v.dispatchEvent(ev('pointerup', P.x + P.w * 0.4)); await new Promise((ok) => setTimeout(ok, 30)); return INK.groups().length > P.before; }) },   // eslint-disable-line no-undef
  wheel: { act: async (f, p) => { const b = await (await f.$('#verses')).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.wheel(0, 300); } },
  key: { act: async (f) => { await f.evaluate(() => { document.getElementById('verses').tabIndex = -1; }); await f.locator('#verses').press('Shift'); } },   // focus without a pointer, then a key
  select: { act: async (f, p) => { const b = await (await f.$('#verses .verse .ven')).boundingBox(); await p.mouse.move(b.x + 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2, { steps: 4 }); await p.mouse.up(); } },
};
for (const [name, S] of Object.entries(STARTS)) test(`j (${name}): the reader starts while a newer reading.json is held: no jump${S.end ? '; the stroke completes and is saved in Romans 8' : ''}`, { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  N.reading(12, Date.now());
  const L = await launch(ctx, 300); const rule = N.proxy.rule; N.proxy.rule = (u) => rule(u) + (READING.test(u) ? 3000 : 0);
  const open = await until(L.p, (s) => s.at === '44.8' && s.loading === false && s.dots >= 1, 20000, 'Romans 8 with its notes (the pen is enabled)');
  const done0 = N.proxy.log.done.length, ink8 = N.inkN(8);
  assert.ok(!N.proxy.log.done.some((x) => READING.test(x.key.replace(/^GET /, '')) && x.at >= L.t0), 'CONTROL: reading.json is still held');
  await S.act(open.f, L.p);
  for (let i = 0; i < 100 && !N.proxy.log.done.slice(done0).some((x) => READING.test(x.key.replace(/^GET /, ''))); i++) await L.p.waitForTimeout(50);
  assert.ok(N.proxy.log.done.slice(done0).some((x) => READING.test(x.key.replace(/^GET /, ''))), 'CONTROL: reading.json (Romans 12, newer) arrived meanwhile');
  await L.p.waitForTimeout(500);   // its answer reaches the page
  if (S.end) { assert.equal(await S.end(open.f), true, 'the stroke completes'); await settle(() => N.inkN(8) === ink8 + 1, 'and is saved in Romans 8'); }
  await L.p.waitForTimeout(800);
  const s = await state(open.f);
  assert.deepEqual(s.seq.map(([a]) => a), ['44.8'], `no jump (${name})`);
  assert.equal(N.inkN(12), 0, 'nothing written in Romans 12');
  await leave(L.p); await ctx.close();
});
