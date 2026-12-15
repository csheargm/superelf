// ⚙ Save on the wire, then a switch ticked · 保存途中再勾选开关 (GPT review 2026-12-14, data loss, rare race).
// The device rows (Curl, Two pages, …) stay clickable while Save is busy: only Save and Cancel are disabled. Before this fix
// Save's read and merge were on the PAAppPrefs chain but its write was not, so a switch ticked while Save's PUT was on the
// wire read the pre-save prefs and its write landed after Save's: the old JSON box and the old system prompt came back.
// Driven by touch on an iPad-sized page: ⚙, edit the prompt and the JSON under Advanced, Save, tick Curl while the PUT is
// held, then let the server answer the writes in the order sent; a reload reads what the server kept.
// Throwaway root, generated notes, never live data. [webkit-ci]: also runs in the macOS WebKit job (iPad Safari's engine).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, showTopBar } from './helpers-note-link.mjs';

// serviceWorkers 'block': a write the shell's service worker carries is not seen by page.route (WebKit), so it could not be held.
const IPAD = { viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' };   // iPad Air landscape
const PROMPT = 'E2E prompt kept by Save';
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const created = Date.now() - 86400000;
  fs.writeFileSync(path.join(d, 'entry-r1.json'), JSON.stringify({ v: 2, id: 'r1', created, updated: 1, template: 'plain',
    pages: [{ id: 'p1', strokes: [], images: [], pageHtml: '<div>R1</div>', created: 1, updated: 1 }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'r1', title: '', created, updated: created + 1, preview: '', pc: 1 }] }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const stored = (p) => p.evaluate(() => ({ prefs: (ME.appPrefs || {}).notes || {}, prompt: ((ME.systemPrompts || {}).apps || {}).notes || '' }));   // the shell's copy of the server
async function tapIn(p, f, sel) { const g = await f.locator(sel).first().boundingBox(), b = await p.locator('#fr').boundingBox();
  await p.touchscreen.tap(b.x + g.x + g.width / 2, b.y + g.y + g.height / 2); }
async function openSettings(p, f) {
  await showTopBar(f); await tapIn(p, f, '.pag-gear');
  await f.waitForFunction(() => document.querySelector('.pag-ov.on') && !document.querySelector('.pag-ov.on .pag-go').disabled, null, { timeout: 8000 });
}
async function reopen(p) { const f = await openJournal(p, { touch: true }); await f.evaluate(() => { if (window.PATips) PATips.dismiss(); return window.PAAppPrefs.whenIdle(); }); return f; }

test('Curl ticked while ⚙ Save is on the wire keeps the saved prompt and JSON, and the Curl choice', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  const held = [];
  try {
    let f = await reopen(p);
    const at0 = await stored(p);
    assert.equal(at0.prefs.pageTurn, undefined, 'control: Curl is the default (nothing stored), so one tap stores Slide');
    await openSettings(p, f);
    // The user's edits under Advanced: a new system prompt and a new key in the JSON box.
    await f.evaluate(({ prompt }) => {
      const ov = document.querySelector('.pag-ov.on'), adv = ov.querySelector('.pag-adv'); if (adv) adv.open = true;
      const j = ov.querySelector('.pag-mono'), pTa = [...ov.querySelectorAll('textarea.pag-ta')].find((t) => t !== j);
      pTa.value = prompt; pTa.dispatchEvent(new Event('input', { bubbles: true }));
      const v = j.value.trim() ? JSON.parse(j.value) : {}; v.e2eKeep = 7; j.value = JSON.stringify(v, null, 2); j.dispatchEvent(new Event('input', { bubbles: true }));
    }, { prompt: PROMPT });
    // From here the server answers each profile write only when released, in the order the shell sent them.
    await p.route('**/api/profile', (r) => { if (r.request().method() === 'PUT') held.push(r); else r.continue(); });
    await tapIn(p, f, '.pag-ov.on .pag-go');
    for (let i = 0; i < 100 && !held.length; i++) await p.waitForTimeout(50);
    assert.equal(held.length, 1, 'Save\'s write is on the wire');
    assert.equal(await f.evaluate(() => document.querySelector('.pag-ov.on .pag-go').disabled), true, 'Save is busy');
    await tapIn(p, f, '.pag-ov.on .pag-dev-pageTurn');                       // still clickable while Save is busy
    await p.waitForTimeout(600);                                               // the switch's own read and write go out (before: they did)
    for (let i = 0; i < 40; i++) {                                             // answer the writes one at a time, in the order sent
      const r = held.shift(); if (r) await r.continue(); await p.waitForTimeout(250);
      if (!held.length && i > 4 && await f.evaluate(() => !document.querySelector('.pag-ov.on'))) break;
    }
    await f.evaluate(() => window.PAAppPrefs.whenIdle()); await p.waitForTimeout(400);
    assert.equal(held.length, 0, 'every write was answered');
    await p.unroute('**/api/profile');
    f = await reopen(p);                                                       // a reload reads what the server kept
    const st = await stored(p);
    assert.equal(st.prefs.pageTurn, 'slide', 'the Curl switch ticked during Save is stored: ' + JSON.stringify(st));
    assert.equal(st.prefs.e2eKeep, 7, 'the JSON box\'s edit survives the switch\'s write: ' + JSON.stringify(st));
    assert.equal(st.prompt, PROMPT, 'the saved system prompt survives the switch\'s write: ' + JSON.stringify(st));
  } finally {
    // A failed assertion above may leave a write held: let it go so the context closes; its own outcome is not what is tested.
    for (const r of held.splice(0)) await r.continue().catch(() => {});
    await ctx.close();
  }
});
