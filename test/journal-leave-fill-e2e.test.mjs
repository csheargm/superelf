// 离开日记即停止预读 · Leaving the Journal stops its idle fill at once (owner iPad 2026-12-13: Bible verses scrolled
// sluggishly for a while after an open). The shell holds a leaving app's iframe until it is quiet (web/app-frame.js,
// up to 20 s), and that iframe still reads visibilityState 'visible'; the fill gated on that alone, so it went on
// reading the whole journal behind the Bible, and each read kept the hold alive.
// Pins: (1) with the Journal in front the fill still reads every note into memory; (2) once the Bible opens, the
// Journal sends no note read and the shell downloads no note. Throwaway root, never the live node.
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const Y = new Date().getFullYear(), DAY_MS = 86400000;
const N = 40;                    // enough notes that the fill (one read per FILL_GAP_MS) is still running when the Bible opens
const at = (i) => new Date(Y, 0, 1, 8).getTime() + i * DAY_MS;
const tooEarly = Date.now() < at(N) ? `needs ${N} earlier days in this year` : false;
const NOTES = Array.from({ length: N }, (_, i) => ({ id: 'lf' + i, created: at(i), updated: at(i) + 1,
  pages: [{ id: `lf${i}p`, strokes: [{ t: 'pen', c: '#000', w: 0.004, p: [[0.1, 0.2, 0.5], [0.8, 0.3, 0.5]] }], images: [], pageHtml: `<div>L${i}</div>` }] }));
const isNoteRead = (url) => /entry-lf\d+/.test(decodeURIComponent(url));
const AFTER_LEAVE_MS = 3000;     // longer than the shell's quiet hold (500 ms) and many fill steps (150 ms each)

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '', pc: 1 })) }));
  const bible = path.join(notesDir('x'), '..', '..', 'apps', 'bible'); fs.mkdirSync(bible, { recursive: true });   // the root's workspace/apps/bible
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(REPO, 'workspace', 'apps', 'bible', f), path.join(bible, f)); });
after(teardown);

// The Journal open, with every note read it sends (the broker's 'data' kind) and every note download the shell makes counted.
async function open() {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const net = []; p.on('request', (r) => { if (isNoteRead(r.url())) net.push(Date.now()); });
  await p.addInitScript(() => { window.__noteReads = [];
    window.addEventListener('message', (e) => { const m = e.data; if (m && m.pa === 'req' && m.kind === 'data' && /entry-lf\d+/.test(String(m.path))) window.__noteReads.push(Date.now()); }, true); });
  const f = await openJournal(p);
  return { ctx, p, f, net, sent: () => p.evaluate(() => window.__noteReads.slice()) };
}

test('the Journal in front: the idle fill still reads every note into memory', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, f, sent } = await open();
  await f.waitForFunction((n) => VISITS.ids().length === n, N, { timeout: 60000 });   // eslint-disable-line no-undef -- the Journal's own cache
  assert.ok((await sent()).length >= N - 1, 'the fill asked for the notes it did not hold');
  await ctx.close();
});

test('the Bible opened over a filling Journal: no Journal note is read, and the shell downloads none, after the leave', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f, net, sent } = await open();
  await f.waitForFunction(() => VISITS.ids().length >= 6, null, { timeout: 30000 });   // eslint-disable-line no-undef
  const held = await f.evaluate(() => VISITS.ids().length);   // eslint-disable-line no-undef
  assert.ok(held < N - 5, `CONTROL (R14): the fill is still under way when the Bible opens (${held} of ${N} held)`);
  const leaveAt = await p.evaluate(() => { const t = Date.now(); openApp('owner', 'bible', 'Bible'); return t; });   // eslint-disable-line no-undef
  await p.waitForTimeout(AFTER_LEAVE_MS);
  const late = (await sent()).filter((t) => t > leaveAt), lateNet = net.filter((t) => t > leaveAt + 300);
  assert.deepEqual(late, [], 'no note read is sent once the Journal is leaving');
  assert.deepEqual(lateNet, [], 'and the shell downloads no note behind it');
  assert.equal(await p.evaluate(() => document.querySelectorAll('iframe:not(#fr)').length), 0, 'the held Journal frame is gone');   // its hold ended at once
  await ctx.close();
});
