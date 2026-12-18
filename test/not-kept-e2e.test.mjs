// 未保存要说出来 · A save that nothing kept is said in red, in a REAL browser at iPhone width (390x844). GPT review
// 2026-12-16 #5: on a browser with no IndexedDB (storage blocked), a Journal save with the node unreachable reached
// neither the node nor this device, came back {code:'network'}, and web/net-quiet.js hid the "not saved" notice of
// held ink; the strokes lived only in memory and closing the page lost them. The real web.mjs on a throwaway root, behind the shaping
// proxy (test/helpers-shape-proxy.mjs); the link to the node is cut ('drop') after the note opened online.
// PA_E2E_ENGINE=webkit runs it in iPhone Safari's engine. PA_SHOTS=<dir> saves the screenshots.
// USER FLOWS:
//  1. IndexedDB blocked, the link cut: held ink (silenced before the fix) shows the red "not saved" notice.
//  2. The same for a line typed in the open note; its notice now names that this device kept nothing.
//  3. CONTROL (R14), the same with IndexedDB: the save is kept on this device and no red notice shows (quiet offline).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium, textMode } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const PHONE = { width: 390, height: 844 };
const OPEN_MS = 60000;      // a cold app frame on a loaded runner; a pass is not slowed
const NOTICE_MS = 20000;    // the Journal's save debounce plus a refused connection: seconds, not tens of seconds
const QUIET_MS = 5000;      // the control: no red notice for this long (test/quiet-offline-e2e.test.mjs QUIET_MS)
const MARK = 'KEPT-NOTE-6620';
let port, root, web, proxy, browser;
const url = () => `http://127.0.0.1:${proxy.port}/`;

before(async () => {
  if (skip) return;
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { offline: { sync_ms: 150, bible_prefetch: false } } });
  const a = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(a, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(a, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'k0', title: 'Kept', created: now, updated: now, preview: '', pc: 1 }] }));
  fs.writeFileSync(path.join(d, 'entry-k0.json'), JSON.stringify({ v: 2, id: 'k0', created: 1, updated: 2,
    pages: [{ id: 'p0', created: 1, updated: 2, pageHtml: `<div>${MARK}</div>`, images: [], strokes: [] }] }));
  web = startWeb(root); await waitReady(port);
  proxy = await startShapeProxy(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (proxy) await proxy.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const appFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/notes/') || f.url() === 'about:srcdoc')) || null;
const notice = (f) => f.evaluate(() => { const n = document.getElementById('pa-notice'); return { on: !!(n && n.classList.contains('on')), text: n ? n.textContent : '' }; });

// The shell with IndexedDB hidden (as storage blocked) or not; the Journal's note opened on a fast link.
async function openNote(noIdb) {
  proxy.rule = () => 0; const from = proxy.log.answers.length;   // answers to THIS open only (the log spans the file)
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true });
  await ctx.addInitScript(([t, hide]) => {
    try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ }
    if (hide && window === window.top) Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined });
  }, [OWNER_TOKEN, noIdb]);
  const p = await ctx.newPage(); await p.goto(url());
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
  assert.equal(await p.evaluate(() => PAOffline.db === null), noIdb, 'CONTROL: the shell has a device store exactly when it should');   // eslint-disable-line no-undef
  await p.evaluate(() => openApp('owner', 'notes', 'notes'));   // eslint-disable-line no-undef
  const t0 = Date.now(); let f = null;
  while (!(f && await f.evaluate((m) => !!document.querySelector('.pan-textlayer') && document.querySelector('.pan-textlayer').textContent.includes(m), MARK).catch(() => false))) {
    assert.ok(Date.now() - t0 < OPEN_MS, 'the note opens online'); await p.waitForTimeout(100); f = appFrame(p);
  }
  await f.evaluate(() => document.querySelectorAll('.pat-tip').forEach((e) => e.remove()));
  // The Journal reads "My templates" after the note shows, last templates/pictures.json (web/stationery-ui loadMine). A link
  // cut while that read is in flight shows "My templates could not be read" in the notice the tests read (CI 2026-12-17,
  // docs/TODO.md). With no device store every read goes over the link, so wait for that answer before any cut.
  if (noIdb) for (const t1 = Date.now(); !proxy.log.answers.slice(from).some((a) => /templates(%2F|\/)pictures\.json/i.test(a.key));) {
    assert.ok(Date.now() - t1 < OPEN_MS, 'the templates read is answered before the link is cut'); await p.waitForTimeout(100); }
  return { ctx, p, f };
}
// A line typed at the end of the note's text in Text mode, as a user would (the same in both engines).
const typeLine = async (f, text) => { await textMode(f); await f.evaluate((t) => { const tl = document.querySelector('.pan-textlayer'); tl.focus();
  const r = document.createRange(); r.selectNodeContents(tl); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  document.execCommand('insertParagraph'); document.execCommand('insertText', false, t); }, text);
  assert.ok((await f.evaluate(() => document.querySelector('.pan-textlayer').textContent)).includes(text), 'CONTROL: the line is in the note'); };

async function waitNotice(p, f) {
  const t0 = Date.now(); let n = await notice(f);
  while (!n.on && Date.now() - t0 < NOTICE_MS) { await p.waitForTimeout(200); n = await notice(f); }
  return { n, ms: Date.now() - t0 };
}
// Held ink (ADR 0057): strokes drawn on a copy shown before its read landed go to the shell as 'ink-add' through the
// Journal's own heldAdd(). Its answer reaches PANet.report RAW (with its code), so a 'network' answer was hidden.
const holdInk = (f, id) => f.evaluate((sid) => heldAdd(entryPath('k0'), [['p0', 0, { id: sid, c: '#000', w: 0.002, p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] }]]), id);   // eslint-disable-line no-undef

test('1. no device store, the link cut: held ink that nothing kept shows the red "not saved" notice', { skip, timeout: 180000 }, async () => {
  const { ctx, p, f } = await openNote(true);
  try {
    assert.equal((await notice(f)).on, false, 'CONTROL: no notice before the ink');
    proxy.rule = () => 'drop';
    // Before the fix the shell answered {code:'network'} and no notice ever showed (the strokes only in memory).
    await holdInk(f, 'held-nk1');
    const { n, ms } = await waitNotice(p, f);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `not-kept-${ENG}-1-ink.png`) });
    assert.equal(n.on, true, 'the red notice shows: the strokes are only in memory');
    assert.match(n.text, /未保存|not saved/i, 'it says not saved');
    assert.match(n.text, /无法保存在本设备|Could not keep it on this device/, 'and why: this device kept nothing');
    console.log(`# ${ENG} held ink, not-kept notice after ${ms} ms: ${n.text.slice(0, 160)}`);
  } finally { proxy.rule = () => 0; await ctx.close(); }
});

// PANote.saveOutcome drops the reply's code, so this notice showed before the fix too; it now names the cause.
test('2. no device store, the link cut: a typed line that nothing kept shows the red notice with its cause', { skip, timeout: 180000 }, async () => {
  const { ctx, p, f } = await openNote(true);
  try {
    proxy.rule = () => 'drop';
    await typeLine(f, 'TYPED-WITH-NO-STORE');
    const { n, ms } = await waitNotice(p, f);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `not-kept-${ENG}-2-text.png`) });
    assert.equal(n.on, true, 'the red notice shows: the text is only in memory');
    assert.match(n.text, /无法保存在本设备|Could not keep it on this device/, 'and why: this device kept nothing');
    console.log(`# ${ENG} typed line, not-kept notice after ${ms} ms: ${n.text.slice(0, 160)}`);
  } finally { proxy.rule = () => 0; await ctx.close(); }
});

test('3. CONTROL: with a device store, the same held ink and typed line are kept here and no red "not saved" shows', { skip, timeout: 180000 }, async () => {
  const { ctx, p, f } = await openNote(false);
  try {
    proxy.rule = () => 'drop';
    await holdInk(f, 'held-k2');
    await typeLine(f, 'TYPED-WITH-STORE');
    const t0 = Date.now();
    // Only a SAVE notice counts here: an unrelated read notice of this throwaway root (seen once: the templates file
    // with a backup beside it) is not what this control measures.
    while (Date.now() - t0 < QUIET_MS) { const n = await notice(f); assert.ok(!(n.on && /未保存|not saved/i.test(n.text)), `no red "not saved" (${n.text})`); await p.waitForTimeout(200); }
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `not-kept-${ENG}-2-control.png`) });
  } finally { proxy.rule = () => 0; await ctx.close(); }
});
