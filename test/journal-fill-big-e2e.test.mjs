// 整本预读 · The idle fill passes over a note that is larger than the whole cache (nightly review 2026-12-14). The fill
// takes free room only; a note it cannot keep sets the room it waits for. A note larger than the cache itself set a
// size no free room ever reaches, so the fill read nothing more for the rest of the session. Twelve notes as in
// journal-fill-skip-e2e: the newest is open, two oversized ones sit between small ones, and the cache is made small
// here (the real cap is 64 MB) through PANoteVisits.create's own maxBytes. Throwaway root, never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

const Y = new Date().getFullYear(), at = (d) => new Date(Y, 0, d, 8).getTime();
const tooEarly = Date.now() < at(13) ? 'needs twelve earlier days in this year (runs from Jan 13)' : false;
const IDS = Array.from({ length: 12 }, (_, i) => 'g' + (i + 1)), BIG = ['g2', 'g5'], OPEN = 'g12';   // the newest note opens
const GOOD = IDS.filter((id) => !BIG.includes(id) && id !== OPEN);
const CAP = 40000, BIG_CHARS = 30000;   // sizeOf counts two bytes a character: 60 kB of text, over the 40 kB cache; a small note is under 1 kB

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const id of IDS) fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ pages: [{ id: id + 'p', strokes: [], images: [], pageHtml: `<div>${BIG.includes(id) ? 'x'.repeat(BIG_CHARS) : id}</div>` }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: '', created: at(i + 1), updated: at(i + 1), preview: '' })) })); });
after(teardown);

test('the idle fill reads every note that fits although two notes between them are larger than the whole cache', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  // Runs in every frame before its scripts: the scroll view on (the fill runs with it), and the Journal's cache made small.
  await p.addInitScript((cap) => {
    try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ }
    let real;
    Object.defineProperty(window, 'PANoteVisits', { configurable: true, get: () => real,
      set: (v) => { real = { ...v, create: (o) => v.create({ ...(o || {}), maxBytes: cap }) }; } });
  }, CAP);
  const f = await openJournal(p);
  await f.waitForFunction((id) => curId === id, OPEN, { timeout: 15000 });   // eslint-disable-line no-undef -- the Journal's own state
  assert.equal(await f.evaluate(() => VISITS.max), CAP, 'CONTROL (R14): the small cache is the one the Journal uses');   // eslint-disable-line no-undef -- the Journal's own cache
  const held = () => f.evaluate((ids) => ids.filter((id) => VISITS.has(id)), IDS);   // eslint-disable-line no-undef -- the Journal's own cache
  // Bounded: the fill starts 1 s after the last input and reads one note per 150 ms.
  await waitFor(async () => { const h = await held(); return GOOD.every((id) => h.includes(id)); }, 'every note that fits is held in memory', { timeoutMs: 30000 });
  const h = await held();
  assert.deepEqual(BIG.filter((id) => h.includes(id)), [], 'CONTROL (R14): the two oversized notes really could not be kept');
  await ctx.close();
});
