// The real-browser harness of test/stale-build-e2e.test.mjs (docs/adr/0068), moved out of it whole so the suite stays a
// list of user flows: the real web.mjs on a throwaway root behind a shaping proxy, the real worker and its cache, the
// shipped Bible and Journal, generated data only. A return to the page is played by the page's own visibilitychange
// with document.visibilityState set (a headless tab cannot be hidden); a launch is a real new page of the same profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { HEAD_TTL_MS } from '../lib/buildid.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

export const SHA = (c) => c.repeat(7).padEnd(40, '0');   // c: one hex digit (the build id's git half is hex, lib/buildid.mjs)
export const POLL_MS = 3000;          // offline.update_poll_ms here: 3 polls in 9 s
export const S = { browser: null };   // the browser of the suite; each node is a value of its own

// offline: extra node config (e.g. update_commit_ms); slugs: the shipped apps the node carries (Tasks for
// test/busy-gaps-e2e.test.mjs). → {root, web, proxy, url, deploy(c), notes, bibleNotes, close()}
export async function node(offline = {}, slugs = ['bible', 'notes']) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { apps: ['bible', 'notes'], bible_prefetch: false, sync_ms: 150, update_poll_ms: POLL_MS, ...offline } } });
  fs.writeFileSync(path.join(root, 'REVISION'), `${SHA('a')}\n2026-12-19\n`);
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const slug of slugs) {
    const d = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(d, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', slug, f), path.join(d, f));
  }
  seedNotes(path.join(root, 'workspace', 'data', 'notes'));
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  // A deploy: the new REVISION (read by the node within HEAD_TTL_MS), and the app pages rebuilt (the node caches a built
  // page by its file's stamp; a real deploy restarts it).
  const deploy = async (c) => {
    fs.writeFileSync(path.join(root, 'REVISION'), `${SHA(c)}\n2026-12-19\n`); const t = Date.now() / 1000 + 1;
    for (const slug of slugs) fs.utimesSync(path.join(root, 'workspace', 'apps', slug, 'index.html'), t, t);
    await new Promise((r) => setTimeout(r, HEAD_TTL_MS + 500));
  };
  const close = async () => { await proxy.close(); await stopWeb(web); rmTemp(root); };
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, deploy, close,
    notes: path.join(root, 'workspace', 'data', 'notes'), bibleNotes: path.join(root, 'workspace', 'data', 'bible', 'notes') };
}
// One note of 2 pages, one stroke on each (generated data).
function seedNotes(d) {
  fs.mkdirSync(d, { recursive: true });
  const created = Date.UTC(2026, 0, 1, 9), id = 'n1';
  const pages = [0, 1].map((j) => ({ id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>${id} page ${j + 1}</p>`,
    strokes: [{ id: `${id}p${j}s0`, c: '#202020', w: 0.02, p: [[0.1, 0.3, 0.5], [0.9, 0.31, 0.5]] }] }));
  fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: id, created, updated: created, preview: '', pc: 2 }] }));
}
export const strokesOnDisk = (N, id) => readNoteJson(path.join(N.notes, `entry-${id}.json`)).pages.reduce((n, p) => n + (p.strokes || []).length, 0);
// Every note file under dir, as text (a word typed into it is found wherever the app put it).
export const notesText = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.stringify(readNoteJson(path.join(dir, f)))).join('\n'); } catch { return ''; } };

// Each top-level load of a tab counts itself in that tab's sessionStorage: a reload is a load.
export async function context() {
  const ctx = await S.browser.newContext({ viewport: { width: 820, height: 1180 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); if (window === window.top) sessionStorage.setItem('e2e_loads', String(Number(sessionStorage.getItem('e2e_loads') || 0) + 1)); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
// F1's witness (ADR 0068): every document (the shell and each app frame) reports when it was born, each press and key it
// gets (with its target), the shell's last check (the one-per-build mark is written right after it, in the same task),
// the cover put on and painted, and the line shown. → the list the reports land in, in page time (one clock for all).
export async function witness(ctx) {
  const ev = [];
  await ctx.exposeBinding('__e2eEv', (_src, e) => { ev.push(e); });
  await ctx.addInitScript(() => {
    const doc = String(performance.timeOrigin) + Math.random(), top = window === window.top;
    const send = (o) => { try { window.__e2eEv({ ...o, doc, top, t: Date.now() }); } catch { /* no binding in this frame */ } };
    send({ kind: 'born' });
    for (const ty of ['pointerdown', 'keydown']) addEventListener(ty, (e) => send({ kind: ty, target: (e.target && e.target.id) || '' }), true);
    if (!top) return;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'pa_auto_reloaded') send({ kind: 'check' }); return set.apply(this, arguments); };
    let cover = null, line = false;
    new MutationObserver(() => {
      const c = document.getElementById('updCover');
      if (c && c !== cover) { cover = c; send({ kind: 'cover' }); requestAnimationFrame(() => requestAnimationFrame(() => send({ kind: 'painted' }))); }
      const on = !!document.querySelector('#updBar.on'); if (on && !line) send({ kind: 'line' }); line = on;
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  return ev;
}
// The F1 rule over a witness list. A check followed by a new shell document is a reload by itself: from that check on, no
// press or key may reach any document that was alive at it (the cover takes them: target 'updCover'), and the cover is
// painted (or the old page replaced) within about 100 ms. A line shown in a document after its check (the cover gone) must never be followed by a
// reload of it. → {reloads, worstCoverMs, replacedMs (the check to the new document), blocked, violations}
export function judgeF1(ev) {
  const born = new Map(); for (const e of ev) if (e.kind === 'born' && !born.has(e.doc)) born.set(e.doc, e.t);
  const tops = ev.filter((e) => e.kind === 'born' && e.top).map((e) => e.t);
  const out = { reloads: 0, worstCoverMs: 0, blocked: 0, violations: [] };
  for (const c of ev.filter((e) => e.kind === 'check')) {
    const next = tops.find((t) => t > c.t), alive = [...born].filter(([, t]) => t <= c.t).map(([d]) => d);
    const painted = ev.find((e) => e.kind === 'painted' && e.doc === c.doc && e.t >= c.t);
    const lineAfter = ev.find((e) => e.kind === 'line' && e.doc === c.doc && e.t > c.t);
    if (next === undefined) continue;
    out.reloads++;
    if (lineAfter && lineAfter.t < next) out.violations.push(`the line showed at +${lineAfter.t - c.t} ms and the page still reloaded at +${next - c.t} ms`);
    const cover = ev.find((e) => e.kind === 'cover' && e.doc === c.doc && e.t >= c.t && e.t <= next);
    if (!cover) out.violations.push('no cover before the reload');
    // Covered: painted, or the old page already replaced before a frame could be painted (the shell came from the worker).
    out.worstCoverMs = Math.max(out.worstCoverMs, (painted && painted.t < next ? painted.t : next) - c.t);
    out.replacedMs = Math.max(out.replacedMs || 0, next - c.t);
    for (const e of ev) {
      if (!['pointerdown', 'keydown'].includes(e.kind) || e.t <= c.t || !alive.includes(e.doc)) continue;
      if (e.target === 'updCover') out.blocked++; else out.violations.push(`${e.kind} reached the old ${e.top ? 'shell' : 'app'} at +${e.t - c.t} ms (target '${e.target}')`);
    }
  }
  return out;
}

export const loads = async (p) => { for (let i = 0; i < 40; i++) { const n = await p.evaluate(() => Number(sessionStorage.getItem('e2e_loads'))).catch(() => null); if (n != null) return n; await p.waitForTimeout(250); } return null; };
export const footerBuild = (p) => p.evaluate(() => { const m = /\bv\d[^ ]* · (.+)$/.exec(((document.querySelector('#ver-lbl') || {}).textContent || '').trim()); return m ? m[1] : ''; }).catch(() => '');
export async function buildBy(p, c, ms) { let b = ''; for (const end = Date.now() + ms; Date.now() < end;) { b = await footerBuild(p); if (b.startsWith(c.repeat(7))) return b; await p.waitForTimeout(250); } return b; }
export const lineOn = (p) => p.evaluate(() => !!document.querySelector('#updBar.on')).catch(() => false);
export const why = (p) => p.evaluate(() => (typeof PAUpdate.last === 'function' ? PAUpdate.last() : '')).catch(() => '');
// The page's return: the state a hidden page reports, and the event the browser sends; frames: the app frames too (a
// real hide reaches every document; the shell alone is the case review B2 found).
export async function setVisible(p, on, frames = false) {
  const flip = (v) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  if (frames) for (const f of p.frames()) if (f !== p.mainFrame()) await f.evaluate(flip, on).catch(() => { /* a frame that is going */ });
  await p.evaluate(flip, on);
}
// A shell on a fast link: signed in, the worker in control, the node's config in hand.
export async function shell(N, ctx) {
  N.proxy.rule = () => 0;
  const p = await ctx.newPage();
  await p.goto(N.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.waitForFunction((ms) => navigator.serviceWorker.controller && PASW.status().bundle === 'ok' && (typeof PACacheFirst.pollMs !== 'function' || PACacheFirst.pollMs() === ms), POLL_MS, { timeout: 30000 });
  return p;
}
export async function appFrame(p, isIt, ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    for (const f of p.frames()) if (f !== p.mainFrame() && await f.evaluate(isIt).catch(() => false)) return f;
    await p.waitForTimeout(100);
  }
  return null;
}
export const BIBLE_READY = () => typeof goChapter === 'function' && document.querySelectorAll('.verse').length > 3 && !ANN_LOADING;   // eslint-disable-line no-undef
export const JOURNAL_READY = () => typeof openEntry === 'function' && typeof curId !== 'undefined' && !!document.querySelector('.pan-ink') && !document.querySelector('.pan-lock.on');   // eslint-disable-line no-undef
export async function openIn(p, slug, ready) { await p.evaluate((s) => openApp('owner', s, s), slug); const f = await appFrame(p, ready); assert.ok(f, `${slug} opened`); return f; }
const DWELL_MS = 5000;   // the Bible keeps a chapter in its reading history after RH_DWELL_MS (4 s): the place a launch restores
// The Bible on chapter [b, c] (dwell: read long enough to be the chapter a launch brings back).
export async function bibleAt(p, b, c, dwell = true) {
  const f = await openIn(p, 'bible', BIBLE_READY);
  await f.evaluate(([b, c]) => goChapter(b, c), [b, c]);   // eslint-disable-line no-undef
  await f.waitForFunction(([b, c]) => bookIdx === b && chapter === c && document.querySelectorAll('.verse').length > 3 && !ANN_LOADING, [b, c], { timeout: 20000 });   // eslint-disable-line no-undef
  if (dwell) await p.waitForTimeout(DWELL_MS);
  return f;
}
export async function sameChapter(p, b, c) {
  const f = await appFrame(p, BIBLE_READY);
  assert.ok(f, 'the Bible is open again');
  await f.waitForFunction(([b, c]) => bookIdx === b && chapter === c, [b, c], { timeout: 20000 }).catch(() => null);   // eslint-disable-line no-undef
  assert.deepEqual(await f.evaluate(() => [bookIdx, chapter]), [b, c], 'the same chapter');   // eslint-disable-line no-undef
}
// Settings opened: → {run, node} (the footer line, and the node's line under it once it reads).
export async function settingsLines(p, want) {
  await p.evaluate(() => document.querySelector('#settings').click());
  await p.waitForFunction((re) => new RegExp(re).test((document.querySelector('#ver-node') || {}).textContent || ''), want.source, { timeout: 25000 }).catch(() => null);
  return p.evaluate(() => ({ run: document.querySelector('#ver-lbl').textContent.trim(), node: ((document.querySelector('#ver-node') || {}).textContent || '').trim(), shown: !!document.querySelector('#ver-node:not([hidden])') }));
}
// A pen on the live page, as the Pencil's PointerEvents (page-width units, as test/note-finger-erase-e2e.test.mjs).
export const pen = (f, t, fx, fy) => f.evaluate(([t, fx, fy]) => { const ink = document.querySelector('.pan-ink'), r = ink.getBoundingClientRect();
  ink.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 71, isPrimary: true, clientX: r.left + fx * r.width, clientY: r.top + fy * r.width, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 })); }, [t, fx, fy]);
// Real input through the browser (hit-tested, so a cover takes it): a tap and a stroke on the app frame, and a key.
// Errors while the page goes are the case, not a failure. → how many were sent.
export async function useThePage(p, at) {
  let n = 0;
  try {
    const box = await p.locator('#fr').boundingBox(); if (!box) return n;
    const x = box.x + box.width * (0.3 + 0.4 * at), y = box.y + box.height * 0.6;
    await p.mouse.click(x, y); n++;
    await p.mouse.move(x, y + 30); await p.mouse.down(); for (const dx of [20, 40, 60]) await p.mouse.move(x + dx, y + 30); await p.mouse.up(); n++;
    await p.keyboard.press('KeyA'); n++;
  } catch { /* the page is going: the case */ }
  return n;
}
