// 最近笔记 · Going BACK to a note just visited is instant (owner 2026-12-10: "flipping back and forth … it is still
// not able to load … grab it from the just fetched copy"), in a REAL browser, Continuous book OFF and ON.
// Pins: (1) A → B → A with A's server read delayed 3 s shows A's ink and text at once, from the copy kept when A
// was left; (2) the copy is display only: the real read replaces it (another device's newer save wins), the
// page is read only meanwhile, and an edit after unlock saves on top of the SERVER copy, never the stale
// one. Throwaway root (helpers-note-link), never the live node. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, pageCmd } from './helpers-note-link.mjs';
import { noteSynced } from './helpers-timing.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const SLOW_MS = 3000;   // the delayed read of note A: far longer than "at once" (INSTANT_MS) below
const INSTANT_MS = 1200;   // "at once" with room for a busy CI box; a real read here takes SLOW_MS or more
const ink = (k) => ({ c: '#222', w: 2, p: [[0.2, 0.2 + k / 20, 0.5], [0.5, 0.25 + k / 20, 0.5], [0.7, 0.3 + k / 20, 0.5]] });
const note = (txt, n) => ({ pages: [{ id: 'p-' + txt, strokes: Array.from({ length: n }, (_, k) => ink(k)), images: [], pageHtml: `<div>${txt}</div>` }] });
const NOTES = [
  { id: 'visA', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), nb: note('NOTE-A', 3) },
  { id: 'visB', created: at(Y, 1, 2, 8), updated: Date.now() - 60000, nb: note('NOTE-B', 1) },
];
const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(entryFile(n.id), JSON.stringify(n.nb));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const shows = (f, txt) => f.evaluate((t) => document.querySelector('.pan-textlayer').textContent.includes(t), txt);
const strokes = (f) => f.evaluate(() => pad.inkBoxes().strokes.length);   // eslint-disable-line no-undef -- the Journal's own pad
const unlocked = (f) => f.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 20000 });
async function run(book, go, viewport) {
  seed();
  const ctx = await newContext(viewport ? { viewport } : {}); const p = await ctx.newPage();
  await p.addInitScript((on) => { try { localStorage.setItem('pa_yearbook', on ? '1' : '0'); } catch { /* app frame: no storage */ } }, book);
  // The slow network, in the page: route() does not see the shell's data reads in WebKit, so the shell's own fetch
  // is delayed for note A while window.__slow is set (both engines take the same path).
  await p.addInitScript((ms) => { const f = window.fetch; window.fetch = async (u, o) => {
    if (window.__slow && String(u).includes('entry-visA.json')) await new Promise((x) => setTimeout(x, ms)); return f(u, o); }; }, SLOW_MS);
  const frame = await openJournal(p);
  await go(frame, 'A'); await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-A'), null, { timeout: 15000 }); await unlocked(frame);
  assert.equal(await strokes(frame), 3, 'note A opened with its ink');
  await go(frame, 'B'); await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-B'), null, { timeout: 15000 }); await unlocked(frame);
  // Another device saves A meanwhile: the copy kept in this tab is now STALE (one stroke more on the server).
  fs.writeFileSync(entryFile('visA'), JSON.stringify(note('NOTE-A-NEWER', 4)));
  await p.evaluate(() => { window.__slow = true; });
  const t0 = Date.now(); await go(frame, 'A');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-A'), null, { timeout: INSTANT_MS });
  assert.ok(Date.now() - t0 < INSTANT_MS, `note A shows at once from the visited copy (${Date.now() - t0} ms, the read takes ${SLOW_MS})`);
  assert.equal(await strokes(frame), 3, 'its ink shows at once too');
  assert.ok(await frame.evaluate(() => document.querySelector('.pan-lock').classList.contains('opening')), 'read only under the Opening… curtain while the real read runs');
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-A-NEWER'), null, { timeout: 15000 });
  await unlocked(frame);
  assert.equal(await strokes(frame), 4, 'the real read REPLACED the copy (the other device\'s stroke is there)');
  await p.evaluate(() => { window.__slow = false; });
  // A real edit after unlock (the ＋ page button's own call), saved: it lands on the SERVER copy, never the stale one.
  await frame.evaluate(() => pad.addPage());   // eslint-disable-line no-undef
  await frame.evaluate(() => pad.flush());   // eslint-disable-line no-undef
  const saved = await noteSynced(entryFile('visA'), (n) => n.pages.length === 2);
  assert.equal(saved.pages.length, 2, 'the edit was saved');
  assert.match(saved.pages[0].pageHtml, /NOTE-A-NEWER/, 'on top of the other device\'s save');
  assert.equal(saved.pages[0].strokes.length, 4, 'with its 4 strokes, not the stale copy\'s 3');
  await ctx.close();
}

test('book OFF: A → B → A on a slow read shows A at once; the real read replaces it; an edit saves on the server copy', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  await run(false, (f, k) => f.evaluate((id) => { openEntry(id); }, 'vis' + k));   // eslint-disable-line no-undef -- the drawer's own open
});

test('book ON, one page: prev / next across the day boundary, then back on a slow read, the same', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  let first = true;   // the first open goes through the drawer's open (the book opens on today's blank page); then the book's own turns
  await run(true, async (f, k) => { if (first) { first = false; return f.evaluate(() => { openEntry('visA'); }); }   // eslint-disable-line no-undef
    await new Promise((x) => setTimeout(x, 700));   // past the page turn's slide: a press mid-slide is ignored
    await pageCmd(f, k === 'A' ? 'prev' : 'next'); }, { width: 850, height: 1100 });   // portrait: one page, so › from A is B
});

// The landscape spread with continuous pages (docs/adr/0066): A (one page) on the left, B beside it on the right. › there
// would show a new spread past B, so the way between the two days is a tap on the other day's page, which opens it in place.
// The tap on A's page from B is the way BACK, and it must show A at once from the visited copy too.
test('book ON, two-page spread: a tap on the other day\'s page opens it in place, and back on a slow read, the same', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  let first = true;
  await run(true, async (f) => { if (first) { first = false; return f.evaluate(() => { openEntry('visA'); }); }   // eslint-disable-line no-undef
    // The facing picture painted with the other day's ink (its copy read), then a finger tap on it: a tap only opens.
    await f.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); if (!p || p.style.display !== 'block' || !p.width) return false;
      const d = p.getContext('2d').getImageData(0, 0, p.width, p.height).data; for (let i = 0; i < d.length; i += 16) if (d[i] < 90 && d[i + 3] > 200) return true; return false; }, null, { timeout: 15000, polling: 100 });
    await new Promise((x) => setTimeout(x, 300));
    await f.evaluate(() => { const r = document.querySelector('.pnsp-pic').getBoundingClientRect(), x = r.left + r.width * 0.5, y = r.top + r.height * 0.6, tgt = document.elementFromPoint(x, y);
      const ev = (ty) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 97, isPrimary: true, clientX: x, clientY: y, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
      tgt.dispatchEvent(ev('pointerdown')); tgt.dispatchEvent(ev('pointerup')); }); });
});

// Nightly review 2026-12-11. (1) A note deleted on another device: the read that PROVES it gone must drop the kept
// copy, or every later open previews a note that no longer exists. (2) A NEW note's first save keeps a copy too (it
// had no id before the save, so none was kept and the first way back waited for the read).
const kept = (f, id) => f.evaluate((i) => VISITS.has(i), id);   // eslint-disable-line no-undef -- the Journal's own cache
const openBy = (f, id) => f.evaluate((i) => { openEntry(i); }, id);   // eslint-disable-line no-undef -- the drawer's own open
async function journal() {
  seed();
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '0'); } catch { /* app frame: no storage */ } });
  return { ctx, p, frame: await openJournal(p) };
}
test('a note another device deleted: the read that proves it gone drops the kept copy, so it is never previewed again', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await journal();
  try {
    await openBy(frame, 'visA'); await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-A'), null, { timeout: 15000 }); await unlocked(frame);
    await openBy(frame, 'visB'); await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-B'), null, { timeout: 15000 }); await unlocked(frame);
    assert.equal(await kept(frame, 'visA'), true, 'CONTROL: a copy of note A is kept');
    fs.writeFileSync(entryFile('visA'), JSON.stringify({ v: 1, deleted: true }));   // the other device's tombstone; this tab's list still names A
    await openBy(frame, 'visA');
    await frame.waitForFunction(() => curId === 'visA' && !document.querySelector('.pan-lock.on') && !document.querySelector('.pan-textlayer').textContent.includes('NOTE-A'), null, { timeout: 15000 });   // eslint-disable-line no-undef
    assert.equal(await kept(frame, 'visA'), false, 'the copy went with the read that proved the note deleted');
    await openBy(frame, 'visB'); await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('NOTE-B'), null, { timeout: 15000 }); await unlocked(frame);
    // The next open of A, sampled from the first frame on: the deleted note's words never come back.
    const flashed = await frame.evaluate(async () => { let hit = false; const tl = document.querySelector('.pan-textlayer');
      const mo = new MutationObserver(() => { if (tl.textContent.includes('NOTE-A')) hit = true; }); mo.observe(tl, { childList: true, subtree: true, characterData: true });
      openEntry('visA'); await new Promise((x) => setTimeout(x, 1500)); mo.disconnect(); return hit || document.querySelector('.pan-textlayer').textContent.includes('NOTE-A'); });   // eslint-disable-line no-undef
    assert.equal(flashed, false, 'the deleted note is not previewed on the next open');
  } finally { await ctx.close(); }
});

test('a NEW note: its first save keeps a copy for the way back', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await journal();
  try {
    await frame.evaluate(() => newEntry()); await unlocked(frame);   // eslint-disable-line no-undef -- the Journal's own ＋
    assert.equal(await frame.evaluate(() => curId), null, 'CONTROL: a blank page has no id before its first save');   // eslint-disable-line no-undef
    await frame.evaluate(() => pad.addPage());   // eslint-disable-line no-undef -- a real edit; addPage saves
    await frame.evaluate(() => pad.flush());     // eslint-disable-line no-undef
    const id = await frame.evaluate(() => curId);   // eslint-disable-line no-undef
    assert.ok(id, 'the first save gave the note its id');
    assert.ok(await noteSynced(entryFile(id), () => true, 'and wrote it'), 'and wrote it');
    assert.equal(await kept(frame, id), true, 'a copy of the new note is kept at its first save');
    assert.equal(await frame.evaluate((i) => VISITS.get(i).pages.length, id), 2, 'the note as the user left it (2 pages)');   // eslint-disable-line no-undef
  } finally { await ctx.close(); }
});
