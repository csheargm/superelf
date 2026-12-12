// Journal: the note clicked LAST is the one shown, and ink a device could not keep is tried again
// (nightly review 2026-12-12). Both run the shipped notes page on the app harness (helpers-app), whose pad stub
// carries the engine's own overlapping-load guard (test/harness-pad-race.test.mjs).
//  1. openNow() looked up a preview first (up to MIRROR_PEEK_MS), then reloaded the pad. A click on note A whose
//     lookup was slow, then a quick click on note B, reloaded B first and A after: the view jumped back to A.
//  2. heldAdd(): a failed 'ink-add' (the device did not keep the strokes) is sent again until it is kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, runApp, until, settle } from './helpers-app.mjs';

const pageOf = (id) => ({ id, created: 1, updated: 2, strokes: [{ c: '#111', w: 0.004, p: [[0.1, 0.2]] }], pageHtml: `<div>${id}</div>`, images: [] });
const NOTE = (id) => ({ v: 3, id, created: 1, updated: 2, template: 'ruled', bgColor: '#fdfdfb', pages: [pageOf(id + 'p')] });
const SLOW_MS = 150;   // longer than the clamped preview wait (40 ms), so A's lookup ends after B's reload began

async function withNotes(fn) {
  const h = await startHarness('notes');
  h.put('journal.json', { v: 1, entries: [{ id: 'e0', title: 'A', updated: 1 }, { id: 'e1', title: 'B', updated: 2 }] });
  h.put('entry-e0.json', NOTE('e0')); h.put('entry-e1.json', NOTE('e1'));
  try { await fn(h); } finally { await h.stop(); }
}

test('click note A (slow preview lookup), then quickly note B: B stays open', async () => {
  await withNotes(async (h) => {
    let slow = false, slowReads = 0;
    const relay = async (m) => {
      if (slow && m && m.kind === 'data' && String(m.path || '').includes('entry-e0')) { slowReads++; await new Promise((r) => setTimeout(r, SLOW_MS)); }
      return h.relay(m);
    };
    const A = runApp('notes (live)', relay, ['S', 'openEntry', 'entryPath', 'outgoingPath', 'boot'], { clampTimers: true });
    await until(() => A.S.entries.length === 2, 'boot read the index');
    await settle(6);
    slow = true;
    const first = A.openEntry('e0'), second = A.openEntry('e1');
    const [a, b] = await Promise.all([first, second]);
    await new Promise((r) => setTimeout(r, SLOW_MS * 2)); await settle(6);
    assert.ok(slowReads >= 1, 'CONTROL (R14): the first click really waited on a slow lookup');
    assert.equal(a, false, 'the first open was dropped as superseded');
    assert.notEqual(b, false, 'the second open ran');
    assert.equal(A.outgoingPath(), A.entryPath('e1'), 'the note clicked last is the open one');
    A.stopPads();
  });
});

// GPT review 2026-12-12: an open that already passed its preview lookup and is waiting on its READ must not retitle
// (or reveal in) the note a later open has shown meanwhile.
test('note A\'s read lands after note B is open: A does not retitle B', async () => {
  await withNotes(async (h) => {
    let hold = false, held = 0, release; const gate = new Promise((r) => { release = r; });
    const relay = async (m) => { const out = await h.relay(m);
      if (hold && m && m.kind === 'data' && String(m.path || '').includes('entry-e0')) { held++; await gate; }
      return out; };
    const A = runApp('notes (live)', relay, ['S', 'openEntry', 'entryPath', 'outgoingPath', 'boot'], { clampTimers: true });
    await until(() => A.S.entries.length === 2, 'boot read the index');
    await settle(6);
    const titles = []; A.captured.pads[0].setTitle = (t) => titles.push(t);
    hold = true;
    const first = A.openEntry('e0');
    await new Promise((r) => setTimeout(r, SLOW_MS));   // past the clamped preview wait: A is now inside its read
    assert.notEqual(await A.openEntry('e1'), false, 'B opened');
    const n = titles.length;
    assert.ok(n >= 1 && held >= 1, `CONTROL (R14): B set its title (${n}) while A's read was held (${held})`);
    release();
    assert.equal(await first, false, 'A reports it was superseded');
    await settle(6);
    assert.equal(titles.length, n, 'A set no title after B');
    assert.equal(A.outgoingPath(), A.entryPath('e1'), 'B is still the open note');
    A.stopPads();
  });
});

test('ink this device did not keep is sent again, the same strokes, until it is kept', async () => {
  await withNotes(async (h) => {
    const adds = [];
    const relay = async (m) => {
      if (m && m.kind === 'ink-add') { adds.push(JSON.parse(JSON.stringify(m))); return adds.length === 1 ? { ok: false, code: 'network', error: 'store refused' } : { ok: true, local: true, kept: m.items.length }; }
      return h.relay(m);
    };
    const A = runApp('notes (live)', relay, ['S', 'heldAdd', 'entryPath', 'boot'], { clampTimers: true });
    await until(() => A.S.entries.length === 2, 'boot read the index');
    const stroke = { id: 'held-1', c: '#000', w: 0.002, p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] };
    A.heldAdd(A.entryPath('e0'), [['e0p', 0, stroke]]);
    await until(() => adds.length >= 2, 'the failed add is tried again');
    assert.deepEqual(adds[1].items, [stroke], 'the same stroke');
    assert.equal(adds[1].page, 'e0p'); assert.equal(adds[1].path, adds[0].path);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(adds.length, 2, 'once kept, it is not sent a third time');
    A.stopPads();
  });
});
