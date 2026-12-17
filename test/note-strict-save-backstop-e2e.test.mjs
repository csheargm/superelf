// 只读预览不发保存 · A strict read-only launch copy (PANote reload ro.strict, ADR 0060 P4) sends NO save, whatever asked for
// one. Review 2026-12-17: each control asks roRefuse, and the bookmark ribbon was a second one the list missed. So the pad's
// ONE write (the save guard's `write`) refuses while the copy is read-only: a control that forgets the check still cannot
// send a save. The save is late, never lost: once the copy is released the guard's retry sends it.
// A real browser: the shipped Journal page on a throwaway root (helpers-note-link: never a live node), where a second pad
// is mounted with its own load and save, as the Bible note mounts pads. The probe is the host's own way to ask for a save
// with no control in between (markDirty, flush). PA_E2E_ENGINE=webkit runs it in Safari's engine.
// R11 searched: "roFrozen", "strict:true", "markDirty" in test/ (no suite asks a strict copy's guard for a write).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';

before(async () => { await setup(); });
after(teardown);

// Mounts a pad on a generated note; strict: shows that note as a strict launch copy whose gate (ro.hold) stays shut.
const mount = (frame, strict) => frame.evaluate(async (st) => {
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:420px;height:560px;z-index:99'; document.body.appendChild(host);
  const nb = () => ({ v: 2, id: 'bk', created: 1, updated: 2, pages: [{ id: 'p0', created: 1, updated: 2, pageHtml: '<div>backstop</div>', images: [], strokes: [] }] });
  const T = window.__s = { saves: 0, open: null, pad: null };
  const wait = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); return f(); };
  T.pad = PANote.mount(host, { load: async () => nb(), save: async () => { T.saves++; return { ok: true }; } });   // eslint-disable-line no-undef
  if (!await wait(() => T.pad.loadState().status === 'loaded' && !T.pad.loadState().locked)) return { err: 'the pad never loaded' };
  if (st) { await T.pad.reload(null, { preview: nb(), strict: true, hold: new Promise((r) => { T.open = r; }) });
    if (!await wait(() => T.pad.loadState().status === 'loaded' && !T.pad.loadState().locked)) return { err: 'the copy\'s note never loaded' }; }
  return { ro: T.pad.scroll.info().readOnly, locked: T.pad.loadState().locked, saves: T.saves }; }, strict);
const ask = (frame) => frame.evaluate(async () => { const T = window.__s; T.pad.markDirty(); const r = await T.pad.flush(); return { ok: r.ok, error: r.error || '', saves: T.saves, ro: T.pad.scroll.info().readOnly }; });
const close = (frame) => frame.evaluate(async () => { const T = window.__s; await T.pad.destroy(); T.host = null; });

test('a strict launch copy whose note answered (the gate still shut) sends no save; released, the save that was due is sent', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  try {
    const frame = await openJournal(await ctx.newPage());
    const m = await mount(frame, true);
    assert.deepEqual(m, { ro: true, locked: false, saves: 0 }, 'CONTROL: the copy is read-only, its note is read (the guard is open), nothing saved yet');
    const a = await ask(frame);
    assert.equal(a.saves, 0, `no save reached the host while the copy is read-only (${JSON.stringify(a)})`);
    assert.equal(a.ok, false, 'and the flush says so'); assert.ok(a.error.length > 0, 'with the reason');
    await frame.waitForTimeout(2500);   // past the save debounce (700 ms) and the first retry (1000 ms): still nothing
    assert.equal(await frame.evaluate(() => window.__s.saves), 0, 'and no retry sent one either');
    assert.equal(await frame.evaluate(() => window.__s.pad.scroll.info().readOnly), true, 'CONTROL: still the read-only copy');
    await frame.evaluate(() => window.__s.open(true));   // the host's gate opens: the copy is released
    await frame.waitForFunction(() => window.__s.saves >= 1 && !window.__s.pad.saveState().unsaved, null, { timeout: 20000 });   // the retry ladder's next step (4 s at most here)
    assert.equal(await frame.evaluate(() => window.__s.pad.scroll.info().readOnly), false, 'released: the pad is writable');
    const b = await ask(frame);
    assert.equal(b.ok, true, `and a save asked for now is taken at once (${JSON.stringify(b)})`);
    await close(frame);
  } finally { await ctx.close(); }
});

test('CONTROL: the same probe on an open pad (no launch copy) does send a save', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  try {
    const frame = await openJournal(await ctx.newPage());
    const m = await mount(frame, false);
    assert.deepEqual(m, { ro: false, locked: false, saves: 0 });
    const a = await ask(frame);
    assert.deepEqual([a.ok, a.saves], [true, 1], `the probe saves (${JSON.stringify(a)})`);
    await close(frame);
  } finally { await ctx.close(); }
});
