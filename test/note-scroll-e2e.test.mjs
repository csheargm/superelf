// 上下滚动 · Scroll view (ADR 0054), in a REAL browser: the owner's Journal (workspace/apps/notes) on a throwaway root
// (helpers-note-link: never the live node), two days seeded this year, two pages each. The flow a user takes:
// switch it on in ⚙, scroll across a page and a day boundary (separators and dates), write on page 2 while scrolled
// (it saves to page 2), type, reload (it persists), switch back to flipping. PA_E2E_ENGINE=webkit runs it in Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, drawMode, textMode, notesDir, showTopBar, pageCmd } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
const NOTES = [
  { id: 'd1note', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: [page('a1', 'DAY-ONE-A'), page('a2', 'DAY-ONE-B')] },
  { id: 'd2note', created: at(Y, 1, 2, 8), updated: at(Y, 1, 2, 9), pages: [page('b1', 'DAY-TWO-A'), page('b2', 'DAY-TWO-B')] },
];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
const onDiskNote = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write: the next poll reads it */ } };
const two = (n) => String(n).padStart(2, '0');
const label = (ms) => { const d = new Date(ms); return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' · ' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const liveText = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
const seps = (f) => f.evaluate(() => [...document.querySelectorAll('.pans-sep span')].map((s) => s.textContent));
const dates = (f) => f.evaluate(() => [...document.querySelectorAll('.pans-sep .pans-date')].map((s) => ({ t: s.textContent, left: s.getBoundingClientRect().left < innerWidth / 2 })));
const counter = (f) => f.evaluate(() => document.querySelector('.pan-lbl').textContent);
// Scroll the column so the given block (a picture's data-kind/i, or the live page) sits under the middle of the view.
async function scrollToBlock(f, sel) {
  await f.evaluate((s) => { const st = document.querySelector('.pan-stage'), el = s === 'live' ? document.querySelector('.pan-pageInner') : document.querySelector(s);
    const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, sel);
}
const penStroke = (f, pid) => f.evaluate((id) => { const c = document.querySelector('.pan-ink'), st = document.querySelector('.pan-stage').getBoundingClientRect(), r = c.getBoundingClientRect();
  const y = st.top + st.height / 2;   // the middle of the VIEW: on the live page, wherever the column is scrolled
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: id, isPrimary: true, clientX: x, clientY: y, pressure: 0.6 });
  c.dispatchEvent(ev('pointerdown', r.left + 60)); for (const dx of [90, 130, 170]) c.dispatchEvent(ev('pointermove', r.left + dx)); c.dispatchEvent(ev('pointerup', r.left + 170)); }, pid);

test('scroll view: on in ⚙, pages and days in one column, ink and text land on the page in view, back to flipping', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  let ctx = await newContext(); let p = await ctx.newPage(); let frame = await openJournal(p);
  assert.equal(await frame.evaluate(() => document.querySelector('.pans-cb').checked), false, 'OFF by default (flip view)');
  assert.ok(await frame.evaluate(() => !!(window.PASettingsRows && PASettingsRows.DEVICE_ROWS.some((r) => r.id === 'noteScroll'))), 'the ⚙ row exists');
  // The ⚙ row and its one-time tip (中文 first), beside the row. An app page shows ONE tip per open, so each open's
  // tip is dismissed, as a user would, until the switch's own tip comes up with the ⚙ dialog.
  let tip = '';
  for (let i = 0; i < 10; i++) {
    await frame.waitForTimeout(400);
    if (await frame.evaluate(() => !!document.querySelector('.pat-tip'))) { await frame.locator('.pat-x').click(); await frame.evaluate(() => PATips.whenIdle()); }
    await showTopBar(frame); await frame.locator('.pag-gear').click();
    await frame.waitForSelector('.pat-tip', { timeout: 3000 }).catch(() => {});
    tip = await frame.evaluate(() => document.querySelector('.pat-tip')?.textContent || '');
    if (tip.includes('上下滚动')) break;
    if (tip) { await frame.locator('.pat-x').click(); await frame.evaluate(() => PATips.whenIdle()); }   // another feature's tip: dismissed, so the next open shows the next one
    await p.close(); p = await ctx.newPage(); frame = await openJournal(p);
  }
  assert.match(tip, /^新功能：打开后，各页和各天连成一列，上下滚动/, 'the tip, 中文 first');
  assert.ok(await frame.evaluate(() => { const t = document.querySelector('.pat-tip').getBoundingClientRect(), r = document.querySelector('.pag-dev-noteScroll').closest('label').getBoundingClientRect();
    return Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2) < 200 && t.left >= 0 && t.right <= innerWidth; }), 'the tip sits beside the switch, on screen');
  await frame.locator('.pat-x').click();
  await frame.locator('.pag-dev-noteScroll').check();   // the ⚙ switch itself (check(): clicks until it is ticked)
  await waitFor(async () => (await p.evaluate(() => localStorage.getItem('pa_notescroll'))) === '1', 'the shell stored the device pref');
  await ctx.close();

  // A new open with the switch on: the book's end (day two's last page), its pages and day one above it, in one column.
  ctx = await newContext(); p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pans-col') && document.querySelector('.pan').classList.contains('pans-on'));
  assert.match(await liveText(frame), /DAY-TWO-B/, 'opens on the last written page');
  await waitFor(async () => (await frame.evaluate(() => !!document.querySelector('canvas.pans-pg[data-kind=prev]'))), 'the previous day is in the column (read ahead)', { timeoutMs: 10000 });
  await frame.evaluate(() => PANoteScroll && document.querySelector('.pan-stage').dispatchEvent(new Event('scroll')));
  let s = await seps(frame);
  assert.ok(s.includes(label(NOTES[1].created)), `day two's top line carries its date (${s})`);
  { const d = await dates(frame); assert.ok(d.length && d.every((x) => x.left), `each date sits at the left (${JSON.stringify(d)})`);
    assert.ok(!s.some((x) => /\d+ \/ \d+/.test(x) && /·/.test(x)), 'the right side is the page number only');
    assert.equal(await frame.evaluate(() => { const e = document.querySelector('.payb-date'); return !!e && getComputedStyle(e).display !== 'none'; }), false, 'no second date on the live page'); }
  assert.ok(s.includes('2 / 2'), 'the page line carries "2 / 2"');
  // No gap: each block starts where the one above ends.
  assert.ok(await frame.evaluate(() => { const els = [...document.querySelectorAll('canvas.pans-pg:not([data-kind="live"])'), document.querySelector('.pan-pageInner')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    return els.every((r, i) => i === 0 || Math.abs(r.top - els[i - 1].bottom) < 1.5); }), 'pages join with no gap');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-flip')).display), 'none', 'no flip layer');

  // A finger scrolls the column NATIVELY in Draw (docs/plans/journal-native-scroll.md): the stage lets the browser pan it
  // (touch-action pan-y, momentum included), and a finger drag never flips.
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-stage')).touchAction), 'pan-y', 'native finger scroll in scroll view');
  await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), x = r.left + r.width / 2, y0 = r.top + 500;
    const ev = (t, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: x, clientY: y, width: 10, height: 10 });
    c.dispatchEvent(ev('pointerdown', y0)); for (const dy of [10, 30, 60, 100, 150]) c.dispatchEvent(ev('pointermove', y0 + dy)); c.dispatchEvent(ev('pointerup', y0 + 150)); });
  assert.match(await liveText(frame), /DAY-TWO/, 'and flips nothing');

  // Across the page boundary: the counter names page 1 of day two; the live page stays (a label only, no layer swap).
  await scrollToBlock(frame, 'canvas.pans-pg[data-kind=page][data-i="0"]');
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2', null, { timeout: 10000 });
  assert.match(await liveText(frame), /DAY-TWO-B/, 'the live page did not follow the view');
  // Across the day boundary: day one opens (its last page), and day two is now the picture below it.
  await scrollToBlock(frame, 'canvas.pans-pg[data-d="-1"][data-i="1"]');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('DAY-ONE-B'), null, { timeout: 15000 });
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 10000 });
  s = await seps(frame);
  assert.ok(s.includes(label(NOTES[0].created)) && s.includes(label(NOTES[1].created)), `both dates on their lines (${s})`);
  assert.ok(await frame.evaluate(() => !!document.querySelector('canvas.pans-pg[data-kind=next]')), 'day two is below');

  // Ink on page 2 of day one, written while scrolled (day one's page 2 is the one in view).
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  assert.equal(await counter(frame), '2 / 2');
  await penStroke(frame, 51);
  await waitFor(() => { const n = onDiskNote('d1note'); return n && n.pages[1].strokes.length === 1; }, 'the stroke saved to day one page 2', { timeoutMs: 10000 });
  assert.equal(onDiskNote('d1note').pages[0].strokes.length, 0, 'page 1 untouched');
  assert.equal(onDiskNote('d2note').pages.every((pg) => !pg.strokes.length), true, 'day two untouched');

  // A pen (here a mouse: a trusted press) on page 1 makes it live and the same stroke lands there.
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('.pan-pageInner').getBoundingClientRect();
    st.scrollTop += li.top - (sr.top + sr.height * 0.35); });   // page 2 (live) from 35% of the view down; page 1's picture above it
  await p.waitForTimeout(400);
  const box = await p.locator('#fr').boundingBox();
  const at = await frame.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(), pi = document.querySelector('canvas.pans-pg[data-kind=page][data-i="0"]').getBoundingClientRect();
    return { x: pi.left + 80, y: sr.top + sr.height * 0.15 }; });
  await p.mouse.move(box.x + at.x, box.y + at.y); await p.mouse.down();
  for (const dx of [30, 60, 90]) await p.mouse.move(box.x + at.x + dx, box.y + at.y, { steps: 3 });
  await p.mouse.up();
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page), '1 / 2', 'the page pressed on became the live page');
  await waitFor(() => { const n = onDiskNote('d1note'); return n && n.pages[0].strokes.length === 1; }, 'that first stroke saved to page 1', { timeoutMs: 10000 });
  assert.equal(onDiskNote('d1note').pages[1].strokes.length, 1, 'page 2 keeps its one stroke');
  await scrollToBlock(frame, 'canvas.pans-pg[data-d="0"][data-i="1"]');
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '2 / 2', null, { timeout: 10000 });

  // Type on the page in view: a tap there in the T tool puts the caret on it (page 1 is still the live page).
  await textMode(frame);
  // T focuses the live page's text, which may bring its caret into view once: scroll page 2 back to the middle until it stays.
  for (let i = 0; i < 5 && (await counter(frame)) !== '2 / 2' || i === 0; i++) { await scrollToBlock(frame, 'canvas.pans-pg[data-d="0"][data-i="1"]'); await p.waitForTimeout(400); }
  { const t = await frame.evaluate(() => { const r = document.querySelector('canvas.pans-pg[data-d="0"][data-i="1"]').getBoundingClientRect(), sr = document.querySelector('.pan-stage').getBoundingClientRect();
    return { x: r.left + 80, y: sr.top + sr.height / 2 }; });   // page 2 is under the middle (scrolled there above)
    const under = await frame.evaluate((q) => { const e = document.elementFromPoint(q.x, q.y); return [e && e.tagName + '.' + e.className, document.querySelector('.pan-lbl').textContent, document.querySelector('.pan-lbl').dataset.page, document.querySelector('.pan').className]; }, t);
    await p.mouse.click(box.x + t.x, box.y + t.y);
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 2', null, { timeout: 5000 }).catch((e) => { throw new Error(`the tap made page 2 live (under the tap: ${JSON.stringify(under)}): ${e.message}`); }); }
  await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'); tl.focus(); const r = document.createRange(); r.selectNodeContents(tl); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); });
  await p.keyboard.type(' SCROLL-TYPED');
  await drawMode(frame);
  await waitFor(() => { const n = onDiskNote('d1note'); return n && /SCROLL-TYPED/.test(n.pages[1].pageHtml); }, 'the typed text saved to page 2', { timeoutMs: 10000 });
  await ctx.close();
  ctx = await newContext(); p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  frame = await openJournal(p);
  await frame.waitForFunction(() => !!document.querySelector('.pans-col'));
  await waitFor(async () => (await frame.evaluate(() => !!document.querySelector('canvas.pans-pg[data-kind=prev]'))), 'day one is above again', { timeoutMs: 10000 });
  await scrollToBlock(frame, 'canvas.pans-pg[data-d="-1"][data-i="1"]');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('SCROLL-TYPED'), null, { timeout: 15000 });

  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 10000 });   // the day's real read replaced its read-ahead copy
  // Add page in scroll view: the new page joins the column and is the live one.
  await frame.evaluate(() => document.querySelector('.pan-add').click());
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '3 / 3', null, { timeout: 10000 });
  const s3 = await seps(frame); assert.ok(s3.includes('3 / 3'), 'its line reads "3 / 3": ' + s3);

  // Back to flipping: the column is gone and ‹ › flip with the slide again.
  await frame.evaluate(() => PANoteDevice.noteScroll.set(false));
  await waitFor(async () => (await p.evaluate(() => localStorage.getItem('pa_notescroll'))) === '0', 'OFF stored');
  assert.equal(await frame.evaluate(() => !!document.querySelector('.pans-col')), false, 'no column in flip view');
  // From the added page 3 back one turn. On this wide (landscape) context the owner Journal shows the two-page spread
  // (web/note-spread), so ‹ turns a whole spread: pages 1-2, live page 1. A single-page layout goes to page 2.
  await pageCmd(frame, 'prev');
  // Page 3 sits alone on its spread, so the spread shows only after the turn: read the layout the turn ended in.
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page !== '3 / 3', null, { timeout: 10000 });
  await frame.waitForFunction(() => { const pic = document.querySelector('.pnsp-pic'), sp = !!pic && pic.style.display !== 'none';
    return document.querySelector('.pan-lbl').dataset.page === (sp ? '1 / 3' : '2 / 3')   // the live page (the spread's counter reads "1–2 / 3")
      && document.querySelector('.pan-textlayer').textContent.includes(sp ? 'DAY-ONE-A' : 'DAY-ONE-B'); }, null, { timeout: 10000 });
  await ctx.close();
});
