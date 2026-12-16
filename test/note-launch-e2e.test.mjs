// 启动预览 · The Journal's launch preview from this device, in a REAL browser (ADR 0060 P4, web/note-launch.inline.html).
// Throwaway nodes with generated notes only, behind the shaping proxy (test/helpers-shape-proxy.mjs). Each case warms the
// device first (one open on a fast link: the list and the note are on this device), then relaunches the shell.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS (switch on):
//  1. The note API +1.5 s: the note's text is on screen long before the node answers, read-only ("Updating…"); no ink is
//     taken on the copy; after the answer writing unlocks on the node's copy and a stroke saves.
//  2. The note API hangs: the copy stays after the read limit, read-only, and the page says why; nothing is written.
//  3. Two devices: A edits page 3; B opens its old copy, cannot write on it, shows A's text after the check; nothing lost.
//     Touched: B pressed the copy, so the page stays and one line offers the new copy; a tap shows it.
//  4. A writing replay from launch on loses 0 strokes: none is drawn on the copy, every one drawn after is saved, and the
//     pen waits no longer than the node's answer.
//  5. The copy asks the node for no photo while the note is read (the photo's bytes would share a slow link with the
//     note's read); the photo is asked for, and drawn, once the node answered.
// CONTROLS on a node with the switch off (offline.journal_preview = false): the text waits for the node (1, 2), and the
// reads are today's: the list first, the note only after the list answered (same requests, same order).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { ROOT } from './helpers-app.mjs';

const MARK = 'LAUNCH-MARK-5521', A_TXT = 'DEVICE-A-PAGE3-8810';
const SLOW_MS = 1500;    // the plan's "note API +3 s", halved so a case stays short; well above a device read (a few ms)
const READ_MS = 2500;    // the node's read limit here (offline.read_timeout_ms), so the hang case ends in seconds
const isData = (u) => u.startsWith('/api/data/');
const COMP = fs.readFileSync(path.join(ROOT, 'web', 'note-launch.inline.html'), 'utf8');
// The device language is 中文 here (E2E_LOCALE): PALang shows the Chinese side of each 'zh · en' string.
const zh = (k) => new RegExp(`${k}:'([^']+?) · `).exec(COMP)[1];
const TXT = { updating: zh('updating'), readOnly: zh('readOnly'), newer: zh('newer') };
const page = (id, html) => ({ id, created: 1, updated: 2, pageHtml: html, images: [], strokes: [] });
const NOTE = { v: 2, id: 'nbl', created: 1, updated: 2, pages: [page('p0', `<div>${MARK} first page</div>`), page('p1', '<div>second</div>'), page('p2', '<div>old page three</div>')] };

async function node(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { bible_prefetch: false, read_timeout_ms: READ_MS, ...offline } } });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(app, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'entry-n0.json'), JSON.stringify(NOTE));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'n0', title: 'Launch', created: Date.now(), updated: Date.now(), preview: '', pc: 3 }] }));
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  const disk = () => readNoteJson(path.join(d, 'entry-n0.json'));
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, disk, reset: (nb = NOTE) => fs.writeFileSync(path.join(d, 'entry-n0.json'), JSON.stringify(nb)) };
}
let browser; const N = {};
before(async () => { if (skip) return; N.on = await node({}); N.off = await node({ journal_preview: false }); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); for (const n of Object.values(N)) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

const frameOf = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/notes/') || f.url() === 'about:srcdoc')) || null;
const state = (f) => f.evaluate(() => { const l = document.querySelector('.pan-lock'), ln = document.querySelector('.pnl-line.on');
  return { text: (document.querySelector('.pan-textlayer') || {}).textContent || '', lock: !!(l && l.classList.contains('on')), kept: !!(l && l.classList.contains('kept')),
    lockText: l ? l.textContent : '', line: ln ? ln.textContent : '', locked: typeof pad === 'object' && pad ? pad.loadState().locked : null,   // eslint-disable-line no-undef
    strokes: typeof pad === 'object' && pad ? pad.inkBoxes().strokes.length : -1 }; }).catch(() => null);   // eslint-disable-line no-undef
async function until(p, pred, ms, what) {
  const t0 = Date.now();
  for (;;) { const f = frameOf(p), s = f && await state(f); if (s && pred(s)) return { s, f, ms: Date.now() - t0 }; if (Date.now() - t0 > ms) throw new Error(`${what}: not by ${ms} ms (last ${JSON.stringify(s)})`); await p.waitForTimeout(25); }
}
const ctxOf = async () => { const c = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });   // a touch device: the Journal opens with the pen (pointer: coarse)
  await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN); return c; };
// One open on a fast link: the Journal read once, so its list and note are on this device (the warm set). Then Home.
async function warm(n, ctx) {
  n.proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => { localStorage.setItem('pa_lastapp_on', '1'); openApp('owner', 'notes', 'Journal'); });   // eslint-disable-line no-undef
  await until(p, (s) => s.text.includes(MARK) && !s.lock, 30000, 'warm open');
  // The device's mirror (web/offline-client.js 'pa-offline' / files, key uid/slug/path) holds both, read raw so this runs on any build.
  await p.waitForFunction(() => new Promise((ok) => { const r = indexedDB.open('pa-offline'); r.onerror = () => ok(false);
    r.onsuccess = () => { try { const st = r.result.transaction('files').objectStore('files'), keys = ['owner/notes/journal.json', 'owner/notes/entry-n0.json'];
      let n = 0; keys.forEach((k) => { const g = st.get(k); g.onsuccess = () => { n += g.result ? 1 : 0; if (k === keys[1]) ok(n === 2); }; g.onerror = () => ok(false); }); } catch { ok(false); /* no store yet: polled again */ } }; }), null, { timeout: 15000, polling: 200 });
  await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // eslint-disable-line no-undef
  await p.waitForTimeout(400); await p.close();
}
// A relaunch of the shell: the Journal opens by itself (open last app, P2).
async function launch(n, ctx, rule) { n.proxy.rule = rule; n.proxy.log.seen.length = 0; const p = await ctx.newPage(); const t0 = Date.now(); p.goto(n.url).catch(() => { /* a hung shell answer is the case under test */ }); return { p, t0 }; }
// One pen stroke across the middle of the page, in the frame; returns whether the pad took it.
const penStroke = (f) => f.evaluate(async () => {
  const st = document.querySelector('.pan-stage').getBoundingClientRect(), y = st.top + st.height * 0.6, x0 = st.left + st.width * 0.3;
  const before = pad.inkBoxes().strokes.length;   // eslint-disable-line no-undef
  const send = (type, x) => { const t = document.elementFromPoint(x, y) || document.body;
    t.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, pressure: type === 'pointerup' ? 0 : 0.5, bubbles: true, cancelable: true, composed: true })); };
  send('pointerdown', x0); for (let i = 1; i <= 8; i++) { await new Promise((r) => setTimeout(r, 8)); send('pointermove', x0 + i * 12); } send('pointerup', x0 + 96);
  await new Promise((r) => setTimeout(r, 30));
  return pad.inkBoxes().strokes.length > before; });   // eslint-disable-line no-undef

test('API +1.5 s: the copy is on screen at once, read-only ("Updating…"), takes no ink; then writing unlocks and saves', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const { p } = await launch(N.on, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  assert.equal(shown.s.lock, true, 'read-only: the curtain is up'); assert.equal(shown.s.locked, true);
  assert.ok(shown.s.lockText.includes(TXT.updating), `the small "updating" state (${shown.s.lockText})`);
  assert.equal(await penStroke(shown.f), false, 'no ink on the copy');
  const open = await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'unlocked');
  assert.ok(open.ms > 0);
  assert.equal(await penStroke(open.f), true, 'the pen writes on the node\'s copy');
  for (let i = 0; i < 100 && !(N.on.disk().pages[0].strokes || []).length; i++) await p.waitForTimeout(100);
  assert.equal(N.on.disk().pages[0].strokes.length, 1, 'and the stroke reached the node');
  await ctx.close();
});

test('CONTROL, switch off: with the API +1.5 s the text waits for the node', { skip, timeout: 120000 }, async () => {
  N.off.reset(); const ctx = await ctxOf(); await warm(N.off, ctx);
  const { p, t0 } = await launch(N.off, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  await until(p, (s) => s.text.includes(MARK), 20000, 'the note');
  assert.ok(Date.now() - t0 >= SLOW_MS, 'not before the node answered: no copy is shown');
  await ctx.close();
});

test('API hangs: after the read limit the copy stays, read-only, the page says why, and nothing is written', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const before = fs.statSync(path.join(N.on.root, 'workspace', 'data', 'notes', 'entry-n0.json')).mtimeMs;
  const { p, t0 } = await launch(N.on, ctx, (u) => (isData(u) ? 'hang' : 0));
  await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const kept = await until(p, (s) => s.kept, READ_MS + 15000, 'the kept copy');
  assert.ok(Date.now() - t0 >= READ_MS, 'only after the read limit');
  assert.ok(kept.s.text.includes(MARK), 'the copy is still on screen'); assert.ok(kept.s.lockText.includes(TXT.readOnly), `it says why (${kept.s.lockText})`);
  assert.equal(await penStroke(kept.f), false, 'and takes no ink');
  await p.waitForTimeout(1000);
  assert.equal(fs.statSync(path.join(N.on.root, 'workspace', 'data', 'notes', 'entry-n0.json')).mtimeMs, before, 'nothing was written');
  await ctx.close();
});

test('CONTROL, switch off: with the API hung no note text shows at all', { skip, timeout: 120000 }, async () => {
  N.off.reset(); const ctx = await ctxOf(); await warm(N.off, ctx);
  const { p } = await launch(N.off, ctx, (u) => (isData(u) ? 'hang' : 0));
  await p.waitForTimeout(READ_MS + 3000);
  const f = frameOf(p), s = f && await state(f);
  assert.ok(!(s && s.text.includes(MARK)), 'nothing of the note on screen');
  await ctx.close();
});

// Device A writes page 3 through its own Journal (the broker's save, synced to the node). The notes app's paSave.
async function deviceAEdits(n) {
  const ctx = await ctxOf(); n.proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => openApp('owner', 'notes', 'Journal'));   // eslint-disable-line no-undef
  const { f } = await until(p, (s) => s.text.includes(MARK) && !s.lock, 30000, 'device A open');
  await f.evaluate(async (t) => { const nb = JSON.parse((await paLoad('entry-n0.json')).text); nb.updated = Date.now(); nb.pages[2].pageHtml = `<div>${t}</div>`; nb.pages[2].updated = Date.now();   // eslint-disable-line no-undef
    const r = await paSave('entry-n0.json', nb); if (!r.ok) throw new Error('A save ' + r.error); }, A_TXT);   // eslint-disable-line no-undef
  for (let i = 0; i < 100 && !String(n.disk().pages[2].pageHtml).includes(A_TXT); i++) await p.waitForTimeout(100);
  assert.ok(String(n.disk().pages[2].pageHtml).includes(A_TXT), 'CONTROL: A\'s page 3 is on the node');
  await ctx.close();
}
const page3 = (f) => f.evaluate(async () => { pad.goPage(2); await new Promise((r) => setTimeout(r, 200)); return document.querySelector('.pan-textlayer').textContent; });   // eslint-disable-line no-undef

test('two devices, untouched: B opens its old copy read-only, shows A\'s page 3 after the check, nothing lost', { skip, timeout: 180000 }, async () => {
  N.on.reset(); const b = await ctxOf(); await warm(N.on, b);
  await deviceAEdits(N.on);
  const { p } = await launch(N.on, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(shown.s.locked, true, 'B\'s old copy is read-only (the pen is tried in the touched case: a try is a touch)');
  const open = await until(p, (s) => !s.lock && s.locked === false, 20000, 'B after the check');
  assert.equal(open.s.line, '', 'untouched: swapped quietly, no line');
  assert.ok((await page3(open.f)).includes(A_TXT), 'B shows A\'s text');
  assert.equal(await penStroke(open.f), true, 'B writes on the node\'s copy now');
  for (let i = 0; i < 100 && !(N.on.disk().pages[2].strokes || []).length; i++) await p.waitForTimeout(100);
  const d = N.on.disk();
  assert.ok(String(d.pages[2].pageHtml).includes(A_TXT), 'A\'s edit is still on the node'); assert.equal(d.pages[2].strokes.length, 1, 'and B\'s stroke joined it');
  await b.close();
});

test('two devices, touched: the page B pressed stays; one line offers A\'s copy; a tap shows it', { skip, timeout: 180000 }, async () => {
  N.on.reset(); const b = await ctxOf(); await warm(N.on, b);
  await deviceAEdits(N.on);
  const { p } = await launch(N.on, b, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'B\'s copy');
  assert.equal(await penStroke(shown.f), false, 'B could not write on its old copy');
  await shown.f.evaluate(() => { const st = document.querySelector('.pan-stage').getBoundingClientRect();   // a finger press on the page
    const x = st.left + st.width / 2, y = st.top + st.height / 2, t = document.elementFromPoint(x, y);
    t.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: x, clientY: y, bubbles: true, composed: true }));
    t.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 3, clientX: x, clientY: y, bubbles: true, composed: true })); });
  const held = await until(p, (s) => !!s.line, 20000, 'the line');
  assert.equal(held.s.line, TXT.newer); assert.equal(held.s.locked, true, 'the copy stays read-only meanwhile');
  assert.ok(held.s.text.includes(MARK), 'the page the reader is on stays');
  await held.f.click('.pnl-line.on');
  const open = await until(p, (s) => !s.line && s.locked === false && !s.lock, 5000, 'after the tap');
  assert.ok((await page3(open.f)).includes(A_TXT), 'the tap showed A\'s copy');
  await b.close();
});

test('a writing replay from launch loses 0 strokes: none lands on the copy, all after the answer are saved', { skip, timeout: 120000 }, async () => {
  N.on.reset(); const ctx = await ctxOf(); await warm(N.on, ctx);
  const { p } = await launch(N.on, ctx, (u) => (isData(u) ? SLOW_MS : 0));
  const shown = await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const t1 = Date.now(); let refused = 0, took = 0, firstOk = null;
  while (took < 10) {   // a stroke every ~100 ms from the copy on, until ten strokes were taken
    const f = frameOf(p); const ok = f && await penStroke(f).catch(() => false);
    if (ok) { took++; if (firstOk == null) firstOk = Date.now() - t1; } else refused++;
    if (Date.now() - t1 > SLOW_MS + READ_MS + 5000) assert.fail(`the pen is blocked past the node answer and the read limit: ${JSON.stringify(await state(frameOf(p)))}`);
    await p.waitForTimeout(60);
  }
  assert.ok(refused > 0, `CONTROL (R14): strokes were tried on the copy (${refused})`);
  const s = await state(frameOf(p)); assert.equal(s.strokes, took, 'every stroke the pad took is on the page; none from the copy');
  for (let i = 0; i < 100 && (N.on.disk().pages[0].strokes || []).length < took; i++) await p.waitForTimeout(100);
  assert.equal(N.on.disk().pages[0].strokes.length, took, `all ${took} reached the node: 0 lost (first taken ${firstOk} ms after the copy showed)`);
  assert.ok(shown.ms >= 0);
  await ctx.close();
});

test('switch off = today\'s reads: the note is asked only after the list answered; switch on: beside it', { skip, timeout: 120000 }, async () => {
  const order = async (n) => {
    n.reset(); const ctx = await ctxOf(); await warm(n, ctx);
    const at = {}; const { p } = await launch(n, ctx, (u) => { if (isData(u)) { const k = /journal\.json/.test(u) ? 'idx' : /entry-n0/.test(u) ? 'note' : null; if (k && at[k] == null) at[k] = Date.now(); } return isData(u) ? SLOW_MS : 0; });
    await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'opened');
    const seen = n.proxy.log.seen.filter((k) => k.includes('/api/data/')).map((k) => k.replace(/\?.*$/, '').replace(/^GET /, ''));
    await ctx.close(); return { at, seen };
  };
  const off = await order(N.off), on = await order(N.on);
  assert.ok(off.at.note - off.at.idx >= SLOW_MS - 50, `off: the note read waits for the list (${off.at.note - off.at.idx} ms)`);
  assert.ok(off.seen.indexOf(off.seen.find((k) => k.includes('journal.json'))) < off.seen.indexOf(off.seen.find((k) => k.includes('entry-n0'))), 'off: list first');
  assert.ok(on.at.note - on.at.idx < SLOW_MS - 200, `on: the note read starts beside the list (${on.at.note - on.at.idx} ms)`);
});

// A 1x1 PNG, uploaded through the node's own route so the note holds a real uploads/ path.
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('photos: the copy asks the node for none while the note is read; after the answer the photo is asked for and drawn', { skip, timeout: 120000 }, async () => {
  const port = Number(new URL(N.on.url).port);
  const up = await (await fetch(`http://127.0.0.1:${port}/api/upload`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + OWNER_TOKEN },
    body: JSON.stringify({ name: 'launch-photo.png', data: PNG1 }) })).json();
  assert.ok(up.ok && up.path, `CONTROL: the photo is on the node (${JSON.stringify(up)})`);
  const nb = JSON.parse(JSON.stringify(NOTE)); nb.pages[0].images = [{ id: 'im1', path: up.path, x: 0.6, y: 0.05, w: 0.3, h: 0.2 }];
  N.on.reset(nb); const ctx = await ctxOf(); await warm(N.on, ctx);
  const at = {}; const name = up.path.split('/').pop();
  const { p } = await launch(N.on, ctx, (u) => { if (isData(u)) { const k = u.includes(name) ? 'photo' : /entry-n0/.test(u) ? 'note' : null; if (k && at[k] == null) at[k] = Date.now(); } return isData(u) ? SLOW_MS : 0; });
  await until(p, (s) => s.text.includes(MARK), 15000, 'the copy');
  const open = await until(p, (s) => s.text.includes(MARK) && !s.lock && s.locked === false, 20000, 'unlocked');
  assert.ok(at.note != null, 'CONTROL: the note was read from the node');
  for (let i = 0; i < 100 && at.photo == null; i++) await p.waitForTimeout(50);
  assert.ok(at.photo != null, 'the photo is asked for once the note is open');
  assert.ok(at.photo - at.note >= SLOW_MS - 50, `not before the node answered the note (${at.photo - at.note} ms after the note read began)`);
  let unresolved = 1; for (let i = 0; i < 100 && unresolved; i++) { unresolved = await open.f.evaluate(() => pad.printInfo().pages[0].unresolved); if (unresolved) await p.waitForTimeout(100); }   // eslint-disable-line no-undef
  assert.equal(unresolved, 0, 'and it is drawn');
  N.on.reset(); await ctx.close();
});
