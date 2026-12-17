// Shared by the Journal launch-copy browser suites (ADR 0060 P4): test/note-launch-e2e.test.mjs and
// test/note-launch-review-e2e.test.mjs. Throwaway nodes with generated notes only, behind the shaping proxy
// (test/helpers-shape-proxy.mjs). One copy of each helper (R3).
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { freePort, mkWebRoot, startWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { readNoteJson, SAVE_PAGES_PATH } from '../lib/page-store.mjs';
import { ROOT } from './helpers-app.mjs';

export const MARK = 'LAUNCH-MARK-5521', A_TXT = 'DEVICE-A-PAGE3-8810';
export const SLOW_MS = 1500;    // the plan's "note API +3 s", halved so a case stays short; well above a device read (a few ms)
export const READ_MS = 2500;    // the node's read limit here (offline.read_timeout_ms), so the hang case ends in seconds
export const isData = (u) => u.startsWith('/api/data/');
// Every request that changes a file on the node, as the shaping proxy logged it (`METHOD url`). A note is saved with POST
// /api/save-pages or POST /api/save-data (web.mjs); GET /api/data/ only reads. The detector used to look for a non-GET
// under /api/data/, which no save ever is, so "no save was sent" could not fail (review 2026-12-17). Each suite proves it
// with a control: a real save is seen.
export const isWrite = (k) => /^(POST|PUT|PATCH|DELETE) /.test(k) && [SAVE_PAGES_PATH, '/api/save-data', '/api/restore-data', '/api/data/'].some((w) => k.split(' ')[1].startsWith(w));
export const writesOf = (n) => n.proxy.log.seen.filter(isWrite);
const COMP = fs.readFileSync(path.join(ROOT, 'web', 'note-launch.inline.html'), 'utf8');
// The device language is 中文 here (E2E_LOCALE): PALang shows the Chinese side of each 'zh · en' string.
const zh = (k) => new RegExp(`${k}:'([^']+?) · `).exec(COMP)[1];
export const TXT = { updating: zh('updating'), readOnly: zh('readOnly'), newer: zh('newer'), wait: zh('wait'), tapToWrite: zh('tapToWrite') };
export const page = (id, html) => ({ id, created: 1, updated: 2, pageHtml: html, images: [], strokes: [] });
export const NOTE = { v: 2, id: 'nbl', created: 1, updated: 2, pages: [page('p0', `<div>${MARK} first page</div>`), page('p1', '<div>second</div>'), page('p2', '<div>old page three</div>')] };
export const TITLE = 'Launch';
// The owner Journal's guard while its list is the device copy (P4, saveNote's first line). Only workspace/apps/notes
// carries it (the template has no launch copy), so the pins that hold both hosts identical compare without it.
export const LIST_WAIT_GUARD = '\n    { const why=listWait(); if(why) return {ok:false,error:why}; }';
export const withoutListWait = (src) => src.split(LIST_WAIT_GUARD).join('');

export async function launchNode(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { bible_prefetch: false, read_timeout_ms: READ_MS, ...offline } } });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(app, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const list = (extra = []) => fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'n0', title: TITLE, created: Date.now(), updated: Date.now(), preview: '', pc: 3 }, ...extra] }));
  fs.writeFileSync(path.join(d, 'entry-n0.json'), JSON.stringify(NOTE)); list();
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  const disk = (id = 'n0') => readNoteJson(path.join(d, `entry-${id}.json`));
  const index = () => JSON.parse(fs.readFileSync(path.join(d, 'journal.json'), 'utf8')).entries;
  return { root, dir: d, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, disk, index, list,
    reset: (nb = NOTE) => { fs.writeFileSync(path.join(d, 'entry-n0.json'), JSON.stringify(nb)); list(); } };
}

export const frameOf = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/notes/') || f.url() === 'about:srcdoc')) || null;
export const state = (f) => f.evaluate(() => { const l = document.querySelector('.pan-lock'), ln = document.querySelector('.pnl-line.on');
  return { text: (document.querySelector('.pan-textlayer') || {}).textContent || '', lock: !!(l && l.classList.contains('on')), kept: !!(l && l.classList.contains('kept')),
    lockText: l ? l.textContent : '', line: ln ? ln.textContent : '', locked: typeof pad === 'object' && pad ? pad.loadState().locked : null,   // eslint-disable-line no-undef
    strokes: typeof pad === 'object' && pad ? pad.inkBoxes().strokes.length : -1,   // eslint-disable-line no-undef
    title: (document.querySelector('.pan-htitle') || {}).textContent || '', notice: (document.getElementById('pa-notice') || {}).textContent || '',
    curId: typeof curId !== 'undefined' ? curId : undefined }; }).catch(() => null);   // eslint-disable-line no-undef
export async function until(p, pred, ms, what) {
  const t0 = Date.now();
  for (;;) { const f = frameOf(p), s = f && await state(f); if (s && pred(s)) return { s, f, ms: Date.now() - t0 }; if (Date.now() - t0 > ms) throw new Error(`${what}: not by ${ms} ms (last ${JSON.stringify(s)})`); await p.waitForTimeout(25); }
}
export const ctxOf = async (browser) => { const c = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });   // a touch device: the Journal opens with the pen (pointer: coarse)
  await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN); return c; };
// One open on a fast link: the Journal read once, so its list and note are on this device (the warm set). Then Home.
export async function warm(n, ctx) {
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
export async function launch(n, ctx, rule) { n.proxy.rule = rule; n.proxy.log.seen.length = 0; const p = await ctx.newPage(); const t0 = Date.now(); p.goto(n.url).catch(() => { /* a hung shell answer is the case under test */ }); return { p, t0 }; }
// One pen stroke across the page at height yf, in the frame; returns whether the pad took it.
export const penStroke = (f, yf = 0.6) => f.evaluate(async (yFrac) => {
  const st = document.querySelector('.pan-stage').getBoundingClientRect(), y = st.top + st.height * yFrac, x0 = st.left + st.width * 0.3;
  const before = pad.inkBoxes().strokes.length;   // eslint-disable-line no-undef
  const send = (type, x) => { const t = document.elementFromPoint(x, y) || document.body;
    t.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, pressure: type === 'pointerup' ? 0 : 0.5, bubbles: true, cancelable: true, composed: true })); };
  send('pointerdown', x0); for (let i = 1; i <= 8; i++) { await new Promise((r) => setTimeout(r, 8)); send('pointermove', x0 + i * 12); } send('pointerup', x0 + 96);
  await new Promise((r) => setTimeout(r, 30));
  return pad.inkBoxes().strokes.length > before; }, yf);   // eslint-disable-line no-undef
// A finger press on the middle of the page (a touch: the copy is "touched").
export const fingerPress = (f) => f.evaluate(() => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
  const x = st.left + st.width / 2, y = st.top + st.height / 2, t = document.elementFromPoint(x, y);
  t.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: x, clientY: y, bubbles: true, composed: true }));
  t.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 3, clientX: x, clientY: y, bubbles: true, composed: true })); });
// Device A edits page `pi` of n0 through its own Journal (the broker's save, synced to the node). The notes app's paSave.
export async function deviceAEdits(n, browser, pi = 2, txt = A_TXT) {
  const ctx = await ctxOf(browser); n.proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => openApp('owner', 'notes', 'Journal'));   // eslint-disable-line no-undef
  const { f } = await until(p, (s) => s.text.includes(MARK) && !s.lock, 30000, 'device A open');
  await f.evaluate(async ([i, t]) => { const nb = JSON.parse((await paLoad('entry-n0.json')).text); nb.updated = Date.now(); nb.pages[i].pageHtml = `<div>${t}</div>`; nb.pages[i].updated = Date.now();   // eslint-disable-line no-undef
    const r = await paSave('entry-n0.json', nb); if (!r.ok) throw new Error('A save ' + r.error); }, [pi, txt]);   // eslint-disable-line no-undef
  for (let i = 0; i < 100 && !String(n.disk().pages[pi].pageHtml).includes(txt); i++) await p.waitForTimeout(100);
  assert.ok(String(n.disk().pages[pi].pageHtml).includes(txt), `CONTROL: A's page ${pi + 1} is on the node`);
  await ctx.close();
}
export const page3 = (f) => f.evaluate(async () => { pad.goPage(2); await new Promise((r) => setTimeout(r, 200)); return document.querySelector('.pan-textlayer').textContent; });   // eslint-disable-line no-undef
