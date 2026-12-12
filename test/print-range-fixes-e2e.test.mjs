// 按日期打印的三个修复 · Three date-range print fixes (nightly review 2026-12-08), in a REAL browser on a throwaway root
// (helpers-note-link: never the live node), the shipped Journal and SYNTHETIC notes only.
//  1. 取消 · Cancel pressed while the job is being prepared stops it: nothing reaches the shell, and the next Print works.
//  2. A note created a moment ago, whose FIRST save is still pending, is in the printout (the list is read after the flush).
//  3. Another note's typed text is measured with ITS OWN ruled-line metrics, not the open note's.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const DAY = 86400000;
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const midnight = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
const ink = (id, c) => ({ id, strokes: [{ c, w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] }], pageHtml: '', images: [] });
const NOTES = [
  { id: 'today', created: midnight + 60000, template: 'plain', pages: [ink('t1', '#d00000')] },                        // the OPEN note: plain paper
  { id: 'ruled', created: midnight - 300 * DAY, template: 'notebook', pages: [{ id: 'r1', strokes: [], images: [], pageHtml: '<div>RULED-TEXT</div>' }] },
];
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ v: 2, id: n.id, template: n.template, pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created })) }));
});
after(teardown);

const noTips = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
async function open(vp) {
  const ctx = await newContext({ viewport: vp || { width: 1280, height: 850 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame);
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });   // a test must not open a real dialog
  return { ctx, p, frame };
}
async function openSheet(frame) {
  await frame.locator('.panf-more').click();
  await frame.locator('.panf-menu [data-panf=print]').click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
}
// The shell either prints at once (a fresh tap) or asks for one more tap of its own: answer it as a user does.
async function printed(p) {
  await p.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await p.evaluate(() => window.__printed === 0)) await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__printed > 0 && document.documentElement.classList.contains('pa-printing'), null, { timeout: 10000 });
}
// Per printed sheet: how many sampled pixels in its upper 80% are not paper (the footer's page number is left out).
const sheetInk = (p) => p.evaluate(() => [...document.querySelectorAll('#printRoot img')].map((im) => {
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, Math.round(c.height * 0.8)).data;
  let n = 0; for (let o = 0; o < d.length; o += 4 * 7) if (d[o] + d[o + 1] + d[o + 2] < 600) n++;
  return n;
}));

test('Cancel while the print is being prepared stops the job; the next Print still works', { skip, timeout: 120000 }, async () => {
  const { ctx, p, frame } = await open();
  // The renderer's own stop: a job cancelled while its pages are being drawn hands nothing to the shell.
  assert.deepEqual(await frame.evaluate(() => PAPrint.notes([pad], { cancelled: () => true })), { ok: false, cancelled: true }, 'PAPrint.notes stops when asked');
  assert.equal(await frame.evaluate(async () => { let n = 0; const r = await PAPrint.notes([pad, pad], { cancelled: () => n++ > 0 }); return r.cancelled === true; }), true, 'also between two notes');
  assert.equal(await p.evaluate(() => document.querySelectorAll('#printRoot img').length), 0, 'and nothing reached the shell');
  await openSheet(frame);
  // Print and Cancel in the same task: Cancel arrives while the job is waiting on its first step.
  await frame.evaluate(() => { document.querySelector('.paprr-go').click(); document.querySelector('.paprr-cancel').click(); });
  assert.equal(await frame.evaluate(() => document.querySelector('dialog.paprr').open), false, 'Cancel closes the sheet');
  await p.waitForTimeout(3000);   // far longer than this one-page job takes to reach the shell (measured: under 1 s)
  const st = await p.evaluate(() => ({ printed: window.__printed, imgs: document.querySelectorAll('#printRoot img').length,
    ask: !!(document.getElementById('actConfirm') && document.getElementById('actConfirm').open) }));
  assert.deepEqual(st, { printed: 0, imgs: 0, ask: false }, 'a cancelled job never reaches the shell');
  await openSheet(frame);
  assert.equal(await frame.evaluate(() => document.querySelector('.paprr-go').disabled), false, 'Print is ready again');
  await frame.locator('.paprr-go').click();
  await printed(p);
  const out = await sheetInk(p);
  assert.equal(out.length, 1, 'the next job prints today\'s one page');
  assert.ok(out[0] > 0, 'with its ink');
  assert.equal(await p.evaluate(() => window.__printed), 1, 'one print in all: the cancelled job did not arrive late either');
  await ctx.close();
});

test('a new note whose first save is still pending is in the printout', { skip, timeout: 120000 }, async () => {
  const { ctx, p, frame } = await open();
  // A user who has just written has the app's frame focused. Without this the sheet's showModal() is the frame's first
  // focus, the list re-reads its index from disk at that instant (PAChat wake refresh) and the test would be about
  // that re-read, not about the print (docs/TODO.md 2026-12-08, "wake refresh").
  const reread = p.waitForResponse((r) => /journal\.json/.test(r.url()), { timeout: 3000 }).catch(() => null);   // null: the frame was focused already, no re-read
  await frame.evaluate(() => window.focus()); await reread; await p.waitForTimeout(300);
  await frame.evaluate(() => newEntry());                                   // a blank page: listed only once it is first saved
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'));
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  // One stroke, then ⋯ → Print → Print in the same task: the autosave (700 ms after a stroke) has had no time to run.
  await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 3, x = r.left + r.width / 3;
    const ev = (t, dx) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 9, isPrimary: true, clientX: x + dx, clientY: y, pressure: 0.6 });
    c.dispatchEvent(ev('pointerdown', 0)); for (const dx of [30, 60, 90]) c.dispatchEvent(ev('pointermove', dx)); c.dispatchEvent(ev('pointerup', 90));
    document.querySelector('.panf-more').click(); document.querySelector('.panf-menu [data-panf=print]').click();
    document.querySelector('.paprr [data-q=today]').click(); document.querySelector('.paprr-go').click(); });   // Today: the open note's default "This note" prints only it
  await printed(p);
  const out = await sheetInk(p);
  assert.equal(out.length, 2, `today's saved note AND the one written a moment ago (${JSON.stringify(out)})`);
  for (const n of out) assert.ok(n > 0, `every sheet has ink (${JSON.stringify(out)})`);
  await ctx.close();
});

test('another note\'s typed text is measured with its own ruled-line metrics', { skip, timeout: 120000 }, async () => {
  const { ctx, p, frame } = await open();
  await openSheet(frame);
  await frame.locator('.paprr-from').fill(ymd(midnight - 400 * DAY)); await frame.locator('.paprr-to').fill(ymd(midnight - 200 * DAY));
  await frame.locator('.paprr-go').click();
  await printed(p);
  const m = await frame.evaluate(() => { const live = document.querySelector('.pan-textlayer:not([aria-hidden])'), meas = document.querySelector('.pan-textlayer[aria-hidden=true]');
    return { live: live.style.lineHeight, meas: meas && meas.style.lineHeight, font: meas && meas.style.fontSize, pad: meas && meas.style.paddingTop }; });
  assert.equal(m.live, '', 'control: the open note is plain paper, so its own layer carries no ruled metrics');
  assert.match(String(m.meas), /^\d+px$/, `the ruled note was laid out on its own rule gap (${JSON.stringify(m)})`);
  assert.match(String(m.font), /^\d+px$/, 'with the font size its rules give it');
  // A decimal is allowed: the padding is measured from the font's own ascent (applyMetricsTo), so it is a fraction of a
  // pixel wherever the font's metrics are (a Mac: "28.5px"; the CI runner's font happened to give a whole number).
  assert.match(String(m.pad), /^\d+(\.\d+)?px$/, `starting at its first rule (${JSON.stringify(m)})`);
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-textlayer:not([aria-hidden])').style.lineHeight), '', 'and the open note is untouched');
  await ctx.close();
});
