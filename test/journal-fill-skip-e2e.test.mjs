// 整本预读 · The idle fill passes over a note it cannot read (nightly review 2026-12-13). The fill reads every other
// note of the journal into memory, one at a time. A note whose file cannot be read was asked for again and again, so
// no note after it was ever read. Twelve notes: the newest is open, the four before it are read eagerly (AHEAD_EAGER),
// and the fill must read the seven oldest. Two of those cannot be read and sit between readable ones, so whichever
// way the fill walks the journal, an unreadable note comes before a readable one. Throwaway root, never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

const Y = new Date().getFullYear(), at = (d) => new Date(Y, 0, d, 8).getTime();
const tooEarly = Date.now() < at(13) ? 'needs twelve earlier days in this year (runs from Jan 13)' : false;
const IDS = Array.from({ length: 12 }, (_, i) => 'f' + (i + 1)), BAD = ['f2', 'f5'], OPEN = 'f12';   // the newest note opens
const GOOD = IDS.filter((id) => !BAD.includes(id) && id !== OPEN);

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const id of IDS) fs.writeFileSync(path.join(d, `entry-${id}.json`), BAD.includes(id) ? '{"pages":[{"id":"cut' : JSON.stringify({ pages: [{ id: id + 'p', strokes: [], images: [], pageHtml: `<div>${id}</div>` }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: '', created: at(i + 1), updated: at(i + 1), preview: '' })) })); });
after(teardown);

test('the idle fill reads every readable note although two notes between them cannot be read', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  // The fill runs with the book or the scroll view on (a per-device setting, default off): the scroll view here.
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction((id) => curId === id, OPEN, { timeout: 15000 });   // eslint-disable-line no-undef -- the Journal's own state
  const held = () => f.evaluate((ids) => ids.filter((id) => VISITS.has(id)), IDS);   // eslint-disable-line no-undef -- the Journal's own cache
  // Bounded: the fill starts 1 s after the last scroll and reads one note per 150 ms; an unreadable one answers at once.
  await waitFor(async () => { const h = await held(); return GOOD.every((id) => h.includes(id)); }, 'every readable note is held in memory', { timeoutMs: 30000 });
  const h = await held();
  assert.deepEqual(BAD.filter((id) => h.includes(id)), [], 'CONTROL (R14): the two unreadable notes really were unreadable');
  await ctx.close();
});
