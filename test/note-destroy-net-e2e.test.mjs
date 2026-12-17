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

test('a slow node: a pad closed before the calm curtain\'s own retry timer ran is not read again', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  try {
    const frame = await openJournal(await ctx.newPage());
    const retryMs = await frame.evaluate(() => PANet.RETRY_MS);   // eslint-disable-line no-undef
    assert.ok(retryMs > 0 && retryMs <= 30000, `CONTROL: the curtain's retry interval is known (${retryMs} ms)`);
    const m = await mount(frame, 'timeout');   // a read past its time limit while online: no onBack, the curtain's timer retries
    assert.equal(m.loads, 1); assert.equal(m.st.code, 'timeout');
    const atClose = await close(frame);
    await frame.waitForTimeout(retryMs + 1500);
    assert.equal(await frame.evaluate(() => window.__t.loads), atClose, 'closed before the timer ran: the note is not read again');
  } finally { await ctx.close(); }
});
