// 关闭的笔记不再重试 · A closed pad (PANote destroy) asks for nothing when the network returns. Nightly review 2026-12-17:
// the pad's "network is back" retry (PANet.onBack) was never taken off, so PANet kept every closed pad alive and each
// return of the network read a closed pad's note again and drew it, which asked for its photos; the calm curtain's own
// retry timer (PANet.RETRY_MS) was not stopped by destroy either.
// A real browser: the shipped Journal page on a throwaway root (helpers-note-link: never a live node), where a second
// pad is mounted with a load that fails for a network cause, as the Bible note mounts and closes pads. No note is saved.
// PA_E2E_ENGINE=webkit runs it in Safari's engine.
// R11 searched: "onBack", "destroy()", "calmT", "globalsOff" in test/ (no suite closes a pad and brings the network back).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';

before(async () => { await setup(); });
after(teardown);

// Mounts a pad whose every read fails with `code`, waits for that first read, and counts the reads from then on.
const mount = (frame, code) => frame.evaluate(async (c) => {
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:420px;height:560px;z-index:99'; document.body.appendChild(host);
  const T = window.__t = { loads: 0, host, pad: null };
  T.pad = PANote.mount(host, { load: async () => { T.loads++; return { status: 'failed', error: 'no network (test)', code: c }; } });   // eslint-disable-line no-undef
  for (let i = 0; i < 200 && !(T.loads >= 1 && T.pad.loadState().locked && T.pad.loadState().code === c); i++) await new Promise((r) => setTimeout(r, 25));
  return { loads: T.loads, st: T.pad.loadState() }; }, code);
// The network goes away and comes back, as the shell tells the page (PANet's own setter), then a moment for the retry.
const netBack = (frame, waitMs = 400) => frame.evaluate(async (ms) => { PANet._set(true); PANet._set(false); await new Promise((r) => setTimeout(r, ms)); return window.__t.loads; }, waitMs);   // eslint-disable-line no-undef
const close = (frame) => frame.evaluate(async () => { const T = window.__t; await T.pad.destroy(); T.host.remove(); return T.loads; });

test('the network returns: an open pad reads its note again; a closed pad is never asked again', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  try {
    const frame = await openJournal(await ctx.newPage());
    const m = await mount(frame, 'offline');
    assert.equal(m.loads, 1, 'CONTROL: the pad read once'); assert.equal(m.st.locked, true, `CONTROL: and is locked for a network cause (${JSON.stringify(m.st)})`);
    assert.equal(await netBack(frame), 2, 'CONTROL: while the pad is open, the network\'s return reads the note again');
    const atClose = await close(frame);
    assert.equal(await netBack(frame), atClose, 'closed: the network\'s return reads nothing');
    assert.equal(await netBack(frame), atClose, 'and not on the next return either');
  } finally { await ctx.close(); }
});

// Several pads at once, each with its own counter, so ONE wait of the retry interval (15 s) shows all three cases side by
// side. held: the first read stays outstanding until fail(name) ends it with `code`.
const mountAs = (frame, name, code, held) => frame.evaluate(async ([n, c, h]) => {
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:420px;height:560px;z-index:99'; document.body.appendChild(host);
  const T = (window.__p = window.__p || {})[n] = { loads: 0, host, pad: null, end: null };
  const failed = { status: 'failed', error: 'slow node (test)', code: c };
  T.pad = PANote.mount(host, { load: () => { T.loads++; return h && T.loads === 1 ? new Promise((r) => { T.end = () => r(failed); }) : Promise.resolve(failed); } });   // eslint-disable-line no-undef
  for (let i = 0; i < 200 && !(T.loads >= 1 && (h || (T.pad.loadState().locked && T.pad.loadState().code === c))); i++) await new Promise((r) => setTimeout(r, 25));
  return { loads: T.loads, code: T.pad.loadState().code }; }, [name, code, !!held]);
const closeAs = (frame, name) => frame.evaluate(async (n) => { const T = window.__p[n]; await T.pad.destroy(); T.host.remove(); return T.loads; }, name);
const loadsOf = (frame) => frame.evaluate(() => Object.fromEntries(Object.entries(window.__p).map(([k, T]) => [k, T.loads])));

test('a slow node: the calm curtain\'s retry timer reads an OPEN pad again; a pad closed before it ran, or closed while its read was still out, is not read again', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  try {
    const frame = await openJournal(await ctx.newPage());
    const retryMs = await frame.evaluate(() => PANet.RETRY_MS);   // eslint-disable-line no-undef
    assert.ok(retryMs > 0 && retryMs <= 30000, `CONTROL: the curtain's retry interval is known (${retryMs} ms)`);
    // A read past its time limit while online: no onBack, the curtain's own timer retries.
    const open = await mountAs(frame, 'open', 'timeout'), shut = await mountAs(frame, 'shut', 'timeout'), out = await mountAs(frame, 'out', 'timeout', true);
    assert.deepEqual([open, shut], [{ loads: 1, code: 'timeout' }, { loads: 1, code: 'timeout' }], 'CONTROL: two pads read once and wait behind the calm curtain');
    assert.equal(out.loads, 1, 'CONTROL: the third pad\'s first read is still out');
    assert.equal(await closeAs(frame, 'shut'), 1);
    assert.equal(await closeAs(frame, 'out'), 1);                       // closed with its read outstanding
    await frame.evaluate(() => window.__p.out.end());                   // ...which only now fails: it must not arm the closed pad's retry
    await frame.waitForTimeout(retryMs + 1500);
    const n = await loadsOf(frame);
    assert.ok(n.open >= 2, `CONTROL: the timer does fire on an open pad (read ${n.open} times), so the two checks below are not vacuous`);
    assert.equal(n.shut, 1, 'closed before the timer ran: the note is not read again');
    assert.equal(n.out, 1, 'closed while its read was out, which then failed: no retry was armed, the note is not read again');
    assert.equal(await frame.evaluate(() => !!window.__p.out.host.querySelector('.pan-lock.on.calm')), false, 'and the closed pad draws no curtain for that late failure');
    await closeAs(frame, 'open');
  } finally { await ctx.close(); }
});
