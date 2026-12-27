// 启动预览只读 · the Journal's launch copy (ADR 0060 P4, strict) takes NO change, by any way in. Nightly review 2026-12-17:
// a press on the page was refused, but the floating toolbar sits above the curtain and the keyboard never meets it, so
// Cmd/Ctrl V, the toolbar's Paste and add page still changed the copy, and the change was saved once the node answered.
// Real shell + the owner Journal on a throwaway node with generated notes only (test/helpers-note-launch.mjs), behind the
// shaping proxy. PA_E2E_ENGINE=webkit runs it in Safari's engine.
// R11 searched: "roRefuse", "read-only launch paste", "note-launch-readonly" (no similar suite; the helpers are shared).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, chromium } from './helpers-note-link.mjs';
import { stopWeb } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { MARK, SLOW_MS, isData, writesOf, TXT, launchNode, frameOf, state, until, ctxOf, warm, launch } from './helpers-note-launch.mjs';

let browser, N;
before(async () => { if (skip) return; N = await launchNode({}); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); if (N) { await N.proxy.close(); await stopWeb(N.web); rmTemp(N.root); } });
const isIdx = (u) => /\/journal\.json/.test(u);
const writes = () => writesOf(N);
// One copied pen line, in the clipboard's own shape (web/note-paste.inline.html copySel: box-relative points).
const CLIP = JSON.stringify({ copiedAt: Date.now(), sel: { w: 0.2, h: 0.01, strokes: [{ t: 'pen', c: '#000000', w: 0.006, p: [[0, 0, 0.5], [0.1, 0.01, 0.5], [0.2, 0, 0.5]] }], images: [] } });
// The device's clipboard, kept by the shell as the pad itself asks (saveClip's {pa:'req', kind:'pref', inkClip}).
async function warmWithClip(n, ctx) {
  await warm(n, ctx);
  const p = await ctx.newPage(); n.proxy.rule = () => 0; await p.goto(n.url);
  const { f } = await until(p, (s) => s.text.includes(MARK) && !s.lock, 30000, 'the Journal, to copy in');
  await f.evaluate((c) => parent.postMessage({ pa: 'req', id: 'panclippref', kind: 'pref', inkClip: c }, '*'), CLIP);
  await p.waitForFunction(() => Object.keys(localStorage).some((k) => String(localStorage.getItem(k)).includes('"sel"')), null, { timeout: 5000 });
  await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // eslint-disable-line no-undef
  await p.waitForTimeout(400); await p.close();
}
// Cmd V as the iPad keyboard sends it: a keydown on the pad's document (see test/note-paste-place-e2e.test.mjs `key`).
const cmdV = (f) => f.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', metaKey: true, bubbles: true, cancelable: true })));
const pad = (f) => f.evaluate(() => ({ strokes: pad.inkBoxes().strokes.length, pages: pad.inkBoxes().pages, ro: pad.scroll.info().readOnly,   // eslint-disable-line no-undef
  flash: (document.querySelector('.pan-flash.on') || {}).textContent || '', paste: !!document.querySelector('.pan-pastebtn.pan-has') }));
// A real click where the control is drawn: it only counts as a way in if the curtain does not cover it.
async function clickAt(p, f, sel) {
  const fr = await p.locator('#fr').boundingBox();
  const r = await f.evaluate((s) => { const el = [...document.querySelectorAll(s)].find((e) => e.offsetWidth > 0); if (!el) return null; const b = el.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2, top = document.elementFromPoint(x, y); return { x, y, hit: !!(top && (top === el || el.contains(top))) }; }, sel);
  if (!r || !r.hit) return false;
  await p.mouse.click(fr.x + r.x, fr.y + r.y); return true;
}

test('the launch copy takes no paste (Cmd V, the toolbar button) and no new page; it says why; after the node answered, Paste works', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warmWithClip(N, b);
  const { p } = await launch(N, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  const p0 = await pad(shown.f);
  assert.equal(p0.ro, true, 'CONTROL: the copy is read-only'); assert.equal(p0.paste, true, 'CONTROL: the device clipboard holds the copied line');
  assert.deepEqual([p0.strokes, p0.pages], [0, 3], 'CONTROL: the copy as generated');
  await cmdV(shown.f);
  const p1 = await pad(shown.f);
  assert.equal(p1.strokes, 0, 'Cmd V pasted nothing on the copy');
  assert.ok(p1.flash.includes(TXT.updating), `and the reader is told why (${p1.flash})`);
  const reached = await clickAt(p, shown.f, '.pan-pastebtn');
  // The curtain may cover the button (then no click was made above): its own handler is pressed as well, as the add-page
  // and trash presses below, so this never passes without Paste being tried (nightly review 2026-12-18).
  const pressed = await frameOf(p).evaluate(() => { const el = [...document.querySelectorAll('.pan-pastebtn')].find((e) => e.offsetWidth > 0); if (!el) return false; el.click(); return true; });
  assert.equal(pressed, true, 'CONTROL: the toolbar Paste button is shown and was pressed');
  await p.waitForTimeout(300);
  assert.equal((await pad(frameOf(p))).strokes, 0, `the toolbar's Paste pasted nothing either (button reachable: ${reached})`);
  await frameOf(p).evaluate(() => document.querySelector('.pan-add').click());   // the ⋯ menu's "add page" presses this button (PANoteFloat press)
  await p.waitForTimeout(300);
  const p2 = await pad(frameOf(p));
  assert.equal(p2.ro, true, 'CONTROL: still the copy (the node had not answered yet)');
  assert.deepEqual([p2.strokes, p2.pages], [0, 3], 'no page was added to the copy');
  for (let i = 0; i < 2; i++) { await frameOf(p).evaluate(() => document.querySelector('.pan-delpage').click()); await p.waitForTimeout(200); }   // the trash: arm, then confirm
  const p3 = await pad(frameOf(p));
  assert.equal(p3.ro, true, 'CONTROL: still the copy');
  assert.equal(p3.pages, 3, 'no page was deleted from the copy');
  assert.ok(p3.flash.includes(TXT.updating), `and the reader is told why (${p3.flash})`);
  const open = await until(p, (s) => !s.lock && s.locked === false, SLOW_MS + 6000, 'the node answered');
  assert.deepEqual(writes(), [], 'nothing was sent to the node for the copy');
  assert.deepEqual([N.disk().pages.length, (N.disk().pages[0].strokes || []).length], [3, 0], 'and the note on the node is as it was');
  await cmdV(open.f);
  assert.equal((await pad(open.f)).strokes, 1, 'CONTROL: the same Cmd V pastes once the note is the node\'s');
  for (let i = 0; i < 100 && !(N.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  assert.equal(N.disk().pages[0].strokes.length, 1, 'and that paste is saved');
  assert.ok(writes().length > 0, `CONTROL: the write detector sees that save (${JSON.stringify(N.proxy.log.seen.filter((k) => !k.startsWith('GET ')))})`);
  await b.close();
});

test('the note answered but the list has not (the gate is shut): Cmd V still pastes nothing and no save is sent', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warmWithClip(N, b);
  const { p } = await launch(N, b, (u) => (isData(u) ? (isIdx(u) ? SLOW_MS : 0) : 0));
  await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  await until(p, (s) => s.locked === false && s.lock, SLOW_MS, 'the note read, the curtain still up for the list');
  const f = frameOf(p);
  await cmdV(f);
  assert.equal((await pad(f)).strokes, 0, 'nothing pasted while the list is still the device\'s copy');
  await until(p, (s) => !s.lock && s.locked === false, SLOW_MS + 6000, 'the list answered');
  await p.waitForTimeout(1200);   // past the pad's save debounce: a paste taken above would be sent now
  assert.deepEqual(writes(), [], 'no save was sent');
  assert.equal((N.disk().pages[0].strokes || []).length, 0, 'the note on the node is as it was');
  assert.equal((await state(frameOf(p))).strokes, 0);
  await b.close();
});

// The bookmark ribbon is a button above the curtain: the keyboard reaches it (focus, Space) where a press does not.
const LIST_MS = 2100;
const ribbon = async (p) => { const f = frameOf(p); await f.evaluate(() => document.querySelector('.pnb-rib').focus()); await p.keyboard.press('Space'); await p.waitForTimeout(150);
  return f.evaluate(() => ({ on: document.querySelector('.pnb-rib').classList.contains('on'), focus: document.activeElement === document.querySelector('.pnb-rib'), ro: pad.scroll.info().readOnly,   // eslint-disable-line no-undef
    flash: (document.querySelector('.pan-flash.on') || {}).textContent || '' })); };

test('the bookmark ribbon by keyboard marks nothing on the launch copy, before the note answered and while the list is awaited; no save is sent', { skip, timeout: 180000 }, async () => {
  N.reset(); const b = await ctxOf(browser); await warm(N, b);
  const { p } = await launch(N, b, (u) => (isData(u) ? (isIdx(u) ? LIST_MS : 1000) : 0));   // the note in 1 s, the list later, both inside the node's read limit (READ_MS)
  await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  const r1 = await ribbon(p);
  assert.deepEqual([r1.ro, r1.focus], [true, true], 'CONTROL: the copy is read-only and the ribbon took the keyboard focus');
  assert.equal(r1.on, false, 'Space on the ribbon marked nothing on the copy');
  assert.ok(r1.flash.includes(TXT.updating), `and the reader is told why (${r1.flash})`);
  await until(p, (s) => s.locked === false && s.lock, SLOW_MS + 6000, 'the note read, the curtain still up for the list');
  const r2 = await ribbon(p);
  assert.deepEqual([r2.ro, r2.on], [true, false], 'nor on the node\'s copy while the list is still the device\'s');
  await until(p, (s) => !s.lock && s.locked === false, LIST_MS + 6000, 'the list answered');
  await p.waitForTimeout(4500);   // past the save debounce (700 ms) and the guard's first two retries (1 s, 2 s): a mark taken above would be sent by now
  assert.deepEqual(writes(), [], 'no save was sent');
  assert.equal(N.disk().pages[0].bm, undefined, 'the page on the node has no bookmark');
  const r3 = await ribbon(p);
  assert.deepEqual([r3.ro, r3.on], [false, true], 'CONTROL: the same keys mark the page once the note is the node\'s');
  for (let i = 0; i < 100 && !N.disk().pages[0].bm; i++) await p.waitForTimeout(100);
  assert.ok(N.disk().pages[0].bm, 'and that bookmark is saved');
  assert.ok(writes().length > 0, 'CONTROL: the write detector sees that save');
  await b.close();
});
