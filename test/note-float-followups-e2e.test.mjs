// v5.49.0 floating-toolbar follow-ups (owner 2026-12-08), in a REAL browser: the shell and the shipped Journal
// (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node), synthetic notes only.
// Pins: (a) a pen colour picked while a note is still opening is not replaced by the note's starting tool;
// (b) a pen stroke that starts ON the one-time toolbar tip draws, and the tip goes (its ✕ still works: note-float-e2e);
// (c) at 390 px the Text toolbar is ONE row, 44 px targets, U, S and link one tap away in ⋯ → 更多格式;
// (d) the old Continuous-book tip in Page settings is gone; (e) a device with auto-hide ticked is told once what it
// means now, 中文 first. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci] PA_SHOTS=<dir> saves the Text toolbar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SHOTS = process.env.PA_SHOTS || '';
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  fs.writeFileSync(path.join(d, 'entry-n1.json'), JSON.stringify({ pages: [{ id: 'p', strokes: [], images: [], pageHtml: '<div>hello</div>' }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'n1', title: '', created: t, updated: t }] }));
});
after(teardown);
// After any dismissal write in flight (openJournal's first tap may have closed a tip), or that write lands last.
const seenAllBut = (f, keep) => f.evaluate(async (k) => { await PATips.whenIdle(); return PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== k) }); }, keep || '');
const onTool = (f) => f.evaluate(() => document.querySelector('.pan-tool.on').dataset.tool);

test('(a) a colour picked while the note is still opening stays: the pen is not replaced by the starting tool', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();   // a mouse device: the Journal's starting tool is Select
  await p.addInitScript(() => { const f = window.fetch; window.fetch = async (u, o) => {
    if (window.__slow && String(u).includes('entry-n1.json')) await new Promise((x) => setTimeout(x, 2500)); return f(u, o); }; });
  await p.addInitScript(() => { try { window.__slow = !!sessionStorage.getItem('slow'); } catch { /* the app frame has no storage */ } });
  let frame = await openJournal(p); await seenAllBut(frame);
  assert.equal(await onTool(frame), 'select', 'precondition: the starting tool on a mouse device is Select');
  await p.evaluate(() => sessionStorage.setItem('slow', '1')); await p.reload();
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await p.evaluate(() => openApp('owner', 'notes', 'Journal'));
  frame = null; for (let i = 0; i < 200 && !frame; i++) { frame = p.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await p.waitForTimeout(50); }
  await frame.waitForFunction(() => document.querySelector('.pan-lock.opening.on'), null, { timeout: 15000 });
  await frame.evaluate(() => document.querySelector('.pan-sw[data-color]:not(.on)').click());   // the pen popover's colour, mid-open
  assert.equal(await onTool(frame), 'pen', 'the colour puts the pad on the pen');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('hello') && !document.querySelector('.pan-lock.on'), null, { timeout: 15000 });
  await p.waitForTimeout(300);
  assert.equal(await onTool(frame), 'pen', 'still the pen once the note has opened (not Select again)');
  await ctx.close();
});

test('(b) a pen stroke that starts on the toolbar tip draws, and the tip is dismissed', { skip, timeout: 120000 }, async () => {
  // The tip is brought back AFTER openJournal: its first tap (putting the docked note list away) would dismiss it.
  const ctx = await newContext({ viewport: { width: 1024, height: 1366 } }); const p = await ctx.newPage(); const frame = await openJournal(p);
  // The pen is picked BEFORE the tip comes back: a click on a tool is a press outside the tip and closes it (TAP_NOT_EATEN).
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await seenAllBut(frame, 'note-float-bar');
  await frame.waitForFunction(() => window.PATips.current() === 'note-float-bar', null, { timeout: 8000 });
  const r = await frame.evaluate(async () => {
    const t = document.querySelector('.pat-tip span').getBoundingClientRect(), x = t.left + 6, y = t.top + t.height / 2;
    const first = document.elementFromPoint(x, y);
    const ev = (type, dx) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: 'pen', pointerId: 11, isPrimary: true,
      clientX: x + dx, clientY: y, pressure: 0.6, buttons: type === 'pointerup' ? 0 : 1 });
    first.dispatchEvent(ev('pointerdown', 0));
    for (const dx of [10, 30, 60, 90, 120]) { await new Promise((z) => setTimeout(z, 30)); (document.elementFromPoint(x + dx, y) || document.body).dispatchEvent(ev('pointermove', dx)); }
    (document.elementFromPoint(x + 120, y) || document.body).dispatchEvent(ev('pointerup', 120));
    await new Promise((z) => setTimeout(z, 300));
    return { onTip: !!first.closest('.pat-tip'), tip: PATips.current(), undo: document.querySelector('.panf .pan-undo').disabled };
  });
  assert.ok(r.onTip, 'precondition: the stroke starts on the tip');
  assert.equal(r.tip, null, 'the tip is gone');
  assert.equal(r.undo, false, 'the stroke was drawn (Undo is live)');
  // wait for the re-read list: a shell {pa:'prefs'} push sets seen to null while it re-reads (web/tips.inline.html)
  assert.ok(await frame.waitForFunction(() => (PATips.seen() || []).includes('note-float-bar'), null, { timeout: 5000 }).then(() => true, () => false), 'and remembered as seen');
  await ctx.close();
});

test('(c) at 390 px the Text toolbar is one row of 44 px targets; U, S and link are in ⋯ → 更多格式', { skip, timeout: 120000 }, async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 850 }, { width: 1920, height: 1080 }]) {
    const ctx = await newContext({ viewport: vp, ...(vp.width < 600 ? { hasTouch: true } : {}) }); const p = await ctx.newPage();
    const frame = await openJournal(p); await seenAllBut(frame);
    await frame.locator('.panf-mode').click(); await frame.waitForFunction(() => document.querySelector('.panf').dataset.mode === 'text');
    await p.waitForTimeout(300);
    const row = await frame.evaluate(() => { const bs = [...document.querySelectorAll('.panf button')].filter((b) => b.getClientRects().length && getComputedStyle(b).display !== 'none');
      const rs = bs.map((b) => b.getBoundingClientRect());
      return { n: bs.length, rows: new Set(rs.map((r) => Math.round(r.top))).size, small: rs.filter((r) => r.width < 44 || r.height < 44).length,
        out: rs.filter((r) => r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight).length,
        cmds: bs.map((b) => b.dataset.cmd || (b.classList.contains('pan-flink') ? 'link' : '')).filter(Boolean) }; });
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `text-toolbar-${ENGINE}-${vp.width}.png`) });
    assert.equal(row.rows, 1, `${vp.width}: the Text toolbar is one row (${JSON.stringify(row)})`);
    assert.equal(row.small, 0, `${vp.width}: 44 px targets`); assert.equal(row.out, 0, `${vp.width}: inside the screen`);
    if (vp.width < 600) {
      assert.deepEqual(row.cmds, ['bold', 'italic'], '390: B and I beside the photo shortcut');
      assert.ok(await frame.locator('.panf-photo').isVisible());
      await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=fmt]').click();
      assert.ok(await frame.locator('.panf [data-cmd=underline]').isVisible());
      assert.ok(await frame.evaluate(() => { const s = document.querySelector('.panf [data-cmd=strikeThrough]'), l = document.querySelector('.panf .pan-flink');
        return !!(s.getClientRects().length && l.getClientRects().length); }), '⋯ → 更多格式 shows U, S and link');
    } else if(vp.width===820){
      assert.deepEqual(row.cmds,['bold','italic','underline','outdent','indent']);
      await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=fmt]').click();
      assert.ok(await frame.locator('.panf [data-cmd=strikeThrough]').isVisible());
      assert.ok(await frame.locator('.panf .pan-flink').isVisible());
    } else assert.deepEqual(row.cmds, ['bold','italic','underline','strikeThrough','link','insertUnorderedList','insertOrderedList','outdent','indent'], `${vp.width}: the full row`);
    // These viewports share one account. Put the toolbar back before testing the next default layout.
    if(vp.width<=820){
      await frame.locator('.panf-more').click();
      await frame.locator('.panf-menu [data-panf=fmt]').click();
      await frame.evaluate(()=>PAAppPrefs.whenIdle());
      assert.equal(await frame.locator('.panf-all').count(),0);
    }
    await ctx.close();
  }
});

test('(d) no Continuous-book tip in Page settings; (e) an auto-hide device is told once what auto-hide means now', { skip, timeout: 120000 }, async () => {
  let ctx = await newContext(); let p = await ctx.newPage(); let frame = await openJournal(p);
  assert.ok(!(await frame.evaluate(() => PATips.registered().map((t) => t.id))).includes('journal-year-book'), '(d) the dead tip is not registered');
  await seenAllBut(frame, 'journal-autohide-meaning');
  await p.waitForTimeout(1500);
  assert.notEqual(await frame.evaluate(() => PATips.current()), 'journal-autohide-meaning', '(e) not shown while auto-hide is off');
  await ctx.close();
  ctx = await newContext(); await ctx.addInitScript(() => { try { localStorage.setItem('pa_autohidebar', '1'); } catch { /* app frame */ } });
  p = await ctx.newPage(); frame = await openJournal(p);
  if (!(await frame.evaluate(() => window.PAAutoHideHost.get()))) await frame.evaluate(() => window.PAAutoHideHost.set(true));   // the device setting, as ⚙ ticks it
  await seenAllBut(frame, 'journal-autohide-meaning');   // after openJournal's first tap (see (b))
  await frame.waitForFunction(() => window.PATips.current() === 'journal-autohide-meaning', null, { timeout: 8000 });
  assert.match(await frame.evaluate(() => document.querySelector('.pat-tip').textContent), /^自动隐藏顶栏现在是：显示出来的顶栏几秒后自己隐藏/, '(e) 中文 first');
  await frame.locator('.pat-x').click();
  await ctx.close();
  ctx = await newContext(); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.evaluate(() => window.PAAutoHideHost.set(true)); await p.waitForTimeout(1500);
  assert.notEqual(await frame.evaluate(() => PATips.current()), 'journal-autohide-meaning', '(e) once only');
  await frame.evaluate(() => window.PAAutoHideHost.set(false));
  await ctx.close();
});
