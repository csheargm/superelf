// 联网后照片自动出现 · A photo that could not be read offline loads by itself when the network is back, in a REAL browser.
// Owner iPad 2026-12-16 (v5.74.2): network off, then on again; a Journal day showed its handwriting but its two photos
// stayed grey boxes "even though it is not in offline mode". Cause: PANote's ensureImage cached a photo whose read
// failed as a placeholder for good, so nothing asked for it again (web/note-ui.inline.html imgRetry now does, on
// PANet.onBack). The real web.mjs on a throwaway root with generated notes and generated photos, behind the shaping
// proxy (test/helpers-shape-proxy.mjs). PA_E2E_ENGINE=webkit runs it in Safari's engine; PA_E2E_VIEW=ipad (820x1180,
// default) or iphone (390x844). PA_SHOTS=<dir> saves a screenshot after the photo came back.
// USER FLOWS (no tap and no reload after the link is back, as the owner):
//  A. Relaunch offline: a day whose photo was seen online shows it from this device; a day whose photo was never read
//     on this device is grey offline and shows its photo within BACK_MS of the link coming back.
//  B. No relaunch: the app stays open, the link is cut, a day whose photo is not on the device opens grey; the link
//     comes back and the photo shows. The photo's read really reached the node again (no cached failed answer).
// R11 searched: "onBack", "imgRetry", "photo-back", "unresolved" — reuses printInfo().unresolved; no similar suite.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const VIEW = process.env.PA_E2E_VIEW === 'iphone' ? { width: 390, height: 844 } : { width: 820, height: 1180 };
const OPEN_MS = 60000;      // a cold app frame on a loaded runner; a pass is not slowed
const BACK_MS = 30000;      // the shell re-checks the node every 10 s while offline (OFF_RECHECK_MS): three beats
const SEEN_MS = 15000;      // a photo read online, or from this device's copy
// Four days, one photo each. d0 and d1 are opened online with their photos; d2 and d3 are opened online with their
// photo reads cut, so their text is on this device and their photos are not (the owner's day 92).
const DAYS = ['d0', 'd1', 'd2', 'd3'];
const PIC = (d) => `uploads/photo-${d}.png`;
const MARK = (d) => `PHOTO-DAY-${d}`;
let port, root, web, proxy, browser;
const url = () => `http://127.0.0.1:${proxy.port}/`;

// A solid 64x64 PNG (a 1x1 photo would be one grey-looking pixel in the screenshot).
function solidPng(r, g, b) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4), tc = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4);
    len.writeUInt32BE(d.length); c.writeUInt32BE(crc(tc)); return Buffer.concat([len, tc, c]); };
  const S = 64, ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: S }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(S).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

before(async () => {
  if (skip) return;
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { offline: { sync_ms: 150, bible_prefetch: false, read_timeout_ms: 2500 } } });
  const a = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(a, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(a, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(root, 'workspace', 'uploads'), { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: DAYS.map((id, i) =>
    ({ id, title: id, created: now - i * 86400000, updated: now - i * 86400000, preview: '', pc: 1 })) }));
  DAYS.forEach((id, i) => {
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: 1, updated: 2, pages: [{ id: 'p0', created: 1, updated: 2,
      pageHtml: `<div>${MARK(id)}</div>`, strokes: [], images: [{ id: `im-${id}`, path: PIC(id), x: 0.1, y: 0.2, w: 0.5, h: 0.5 }] }] }));
    fs.writeFileSync(path.join(root, 'workspace', PIC(id)), solidPng(200, 40 + i * 50, 40));
  });
  web = startWeb(root); await waitReady(port);
  proxy = await startShapeProxy(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (proxy) await proxy.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

// Offline the shell writes the app page kept on this device into the frame (about:srcdoc).
const appFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/notes/') || f.url() === 'about:srcdoc')) || null;
// The open day, as the user sees it: its text on the page, and how many of its photos are still placeholders.
const dayState = (f) => f.evaluate(() => { const t = document.querySelector('.pan-textlayer'), info = typeof pad === 'object' && pad && pad.printInfo();   // eslint-disable-line no-undef
  return { text: t ? t.textContent : '', locked: !!document.querySelector('.pan-lock.on'), grey: info && info.pages[0] ? info.pages[0].unresolved : -1 }; }).catch(() => null);
async function until(p, fn, what, ms) {
  const t0 = Date.now(); let last = null;
  for (;;) {
    const f = appFrame(p); last = f && await dayState(f);
    if (last && fn(last)) return { f, ms: Date.now() - t0, s: last };
    if (Date.now() - t0 > ms) throw new Error(`${ENG} ${what}: not within ${ms} ms, last ${JSON.stringify(last)}`);
    await p.waitForTimeout(200);
  }
}
const shows = (id) => (s) => s.text.includes(MARK(id)) && !s.locked;
async function open(p, id, what) {   // the user turns to that day: the Journal's own openEntry, as its day list does
  await appFrame(p).evaluate((x) => openEntry(x), id);   // eslint-disable-line no-undef
  return until(p, shows(id), what, OPEN_MS);
}
const cutPhotos = (ids) => { proxy.rule = (u) => (ids.some((id) => u.includes(PIC(id))) ? 'drop' : 0); };
const cut = () => { proxy.rule = () => 'drop'; };
const restore = () => { proxy.rule = () => 0; };
const photoReads = (id) => proxy.log.seen.filter((k) => k.includes(PIC(id))).length;

async function context() {
  const ctx = await browser.newContext({ viewport: VIEW, hasTouch: true });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
// Online: d0 and d1 with their photos; d2 and d3 with their photo reads cut from the start (the day previews drawn
// ahead read a neighbour's photo too), so their text is on this device and their photos are not.
async function warm(ctx) {
  cutPhotos(['d2', 'd3']);
  const p = await ctx.newPage(); await p.goto(url());
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });
  await p.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
  await p.evaluate(() => { localStorage.setItem('pa_lastapp_on', '1'); openApp('owner', 'notes', 'notes'); });   // eslint-disable-line no-undef
  await until(p, (s) => s.text.length > 0 && !s.locked, 'warm: the Journal opens', OPEN_MS);
  for (const id of ['d0', 'd1']) { await open(p, id, `warm ${id}`); await until(p, (s) => shows(id)(s) && s.grey === 0, `warm: ${id}'s photo shows online`, SEEN_MS); }
  for (const id of ['d2', 'd3']) await open(p, id, `warm ${id} (photo read cut)`);
  let kept = 0;   // the two photos seen online are kept on this device (web/offline-attach.js), and the app page too
  for (let i = 0; i < 75 && kept < 2; i++) { kept = await p.evaluate(async () => (await (await caches.open('pa_attach')).keys()).length); if (kept < 2) await p.waitForTimeout(200); }
  assert.equal(kept, 2, 'CONTROL: only the two photos read online are on this device');
  let page = false;   // the app page is kept on this device, or an offline launch has nothing to show
  for (let i = 0; i < 150 && !page; i++) { page = await p.evaluate(async () => !!(await caches.match('/app/owner/notes/', { ignoreVary: true }))); if (!page) await p.waitForTimeout(200); }
  assert.ok(page, 'CONTROL: the Journal page is kept on this device');
  await open(p, 'd0', 'warm: back to d0');
  return p;
}
async function relaunch(ctx) {
  const p = await ctx.newPage();
  p.goto(url(), { waitUntil: 'commit' }).catch(() => { /* the shell comes from this device: the node is cut */ });
  await p.waitForFunction(() => typeof openApp === 'function', null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
  for (let i = 0; i < 40 && !appFrame(p); i++) await p.waitForTimeout(200);
  if (!appFrame(p)) await p.evaluate(() => openApp('owner', 'notes', 'notes'));   // eslint-disable-line no-undef -- the user taps the app (ADR 0060 P2 boot guard)
  await until(p, (s) => s.text.length > 0 && !s.locked, 'relaunch offline: the Journal opens', OPEN_MS);
  return p;
}
async function backByItself(p, id, what) {
  const before = photoReads(id);
  restore();
  const r = await until(p, (s) => shows(id)(s) && s.grey === 0, `${what}: ${id}'s photo shows after the link is back (no tap, no reload)`, BACK_MS);
  console.log(`# ${ENG} ${VIEW.width}x${VIEW.height} ${what}: ${id}'s photo appeared ${r.ms} ms after the link came back`);
  assert.ok(photoReads(id) > before, 'the photo was read from the node again (no cached failed answer)');
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `photo-back-${ENG}-${VIEW.width}-${what.replace(/\W+/g, '-')}.png`) });
}

test('A. relaunch offline: a photo seen before shows; one never read shows by itself once the link is back', { skip, timeout: 300000 }, async () => {
  const ctx = await context();
  try {
    const w = await warm(ctx);
    await w.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const p = await relaunch(ctx);
    await open(p, 'd1', 'offline d1');
    const seen = await until(p, (s) => shows('d1')(s) && s.grey === 0, 'offline: d1\'s photo (seen online) shows from this device', SEEN_MS);
    console.log(`# ${ENG} ${VIEW.width}x${VIEW.height} A: d1 photo seen before shows offline in ${seen.ms} ms`);
    await open(p, 'd2', 'offline d2');
    await p.waitForTimeout(2000);
    const off = await dayState(appFrame(p));
    assert.equal(off.grey, 1, `CONTROL: d2's photo, never read on this device, is grey offline (${JSON.stringify(off)})`);
    await backByItself(p, 'd2', 'A relaunch');
  } finally { await ctx.close(); }
});

test('B. no relaunch: the link is cut and comes back while the Journal stays open; the grey photo shows by itself', { skip, timeout: 300000 }, async () => {
  const ctx = await context();
  try {
    const p = await warm(ctx);
    cut();
    await open(p, 'd3', 'offline d3, same page');
    await p.waitForTimeout(2000);
    const off = await dayState(appFrame(p));
    assert.equal(off.grey, 1, `CONTROL: d3's photo is grey offline (${JSON.stringify(off)})`);
    await backByItself(p, 'd3', 'B same page');
    await open(p, 'd2', 'online d2');   // a day whose photo failed in the warm-up, on this same page: asked for again too
    await until(p, (s) => shows('d2')(s) && s.grey === 0, 'B: d2\'s photo (failed during warm-up) shows once online', SEEN_MS);
  } finally { await ctx.close(); }
});
