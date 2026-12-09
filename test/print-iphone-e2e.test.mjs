// Printing a Journal note on an iPhone · 在 iPhone 上打印日记笔记
//
// Owner 2026-12-09: on iPhone, ⎙ Print did nothing. iOS returns from window.print() at once whether
// or not a dialog follows, so the shell used to answer "ok" for a print that never opened. The shell
// now watches for `beforeprint`; with none, it asks for one tap in its own chrome and prints inside
// that tap; with still none, the app is told printing is unavailable here.
// Real web.mjs on a throwaway root, the shipped Journal, WebKit with an iPhone profile (R6: Safari's
// engine, not Chromium). The print DIALOG cannot be shown headless, so the shell's window.print is
// replaced by a model of the device that fires `beforeprint` exactly when a dialog would open:
//   ipad   — every call opens a dialog;
//   iphone — the brokered call opens none; a call inside a fresh tap (userActivation) does;
//   never  — no call opens one (control: the failure must be SPOKEN, never a silent success).
// Without Playwright's WebKit the file FAILS, unless PA_E2E_SKIP=1 (see test/helpers-e2e-gate.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const IPHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

let port, web, browser;
before(async () => {
  if (skip) return;
  port = await freePort(); const root = mkWebRoot({ port });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'notes', f), path.join(app, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now(), strokes = [{ p: [[0.1, 0.1, 0.5], [0.5, 0.3, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' }];
  fs.writeFileSync(path.join(d, 'entry-pr.json'), JSON.stringify({ v: 2, id: 'pr', created: t, updated: t, template: 'plain',
    pages: [{ id: 'p0', created: t, updated: t, strokes, pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'pr', title: 'Print me', created: t, updated: t, preview: '' }] }));
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function printOnce(mode) {
  const ctx = await browser.newContext(IPHONE);
  await ctx.addInitScript(([tok, m]) => {
    try { localStorage.setItem('pa_session', tok); } catch { /* the sandboxed app frame has no storage */ }
    if (window !== top) return;
    window.__calls = 0;
    window.print = () => {
      window.__calls++;
      const fresh = !!(navigator.userActivation && navigator.userActivation.isActive);
      const opens = m === 'ipad' || (m === 'iphone' && window.__calls > 1 && fresh);
      if (opens) window.dispatchEvent(new Event('beforeprint'));
    };
  }, [OWNER_TOKEN, mode]);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal frame loaded');
  await frame.waitForFunction(() => window.PANote && document.querySelector('.pan-hprint'));
  await frame.evaluate(() => openEntry('pr'));
  await frame.waitForFunction(() => (document.querySelector('.pan-htitle') || {}).textContent === 'Print me');
  await frame.evaluate(() => document.querySelector('.pan-hprint').click());
  return { ctx, page, frame };
}
const btnFree = (frame) => frame.waitForFunction(() => !document.querySelector('.pan-hprint').disabled, null, { timeout: 15000 });
const flashText = (frame) => frame.evaluate(() => (document.querySelector('.pan-flash') || {}).textContent || '');

test('iPad-like: the brokered print opens a dialog and no extra tap is asked', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await printOnce('ipad');
  await btnFree(frame);
  assert.equal(await page.evaluate(() => document.querySelector('#actConfirm').open), false, 'no confirm');
  assert.equal(await page.evaluate(() => window.__calls), 1);
  assert.ok(!/fail|could not|无法/i.test(await flashText(frame)), 'no error spoken');
  await ctx.close();
});

test('iPhone: no dialog from the brokered call, so one tap in the shell prints inside the gesture', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await printOnce('iphone');
  await page.waitForFunction(() => document.querySelector('#actConfirm').open, null, { timeout: 15000 });
  assert.match(await page.textContent('#acText'), /ready to print/i);
  await page.tap('#acOk');
  await btnFree(frame);
  assert.equal(await page.evaluate(() => window.__calls), 2, 'printed again, inside the tap');
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('pa-printing')), 'the print surface is still held');
  assert.ok(!/fail|could not|无法/i.test(await flashText(frame)), 'no error spoken');
  await ctx.close();
});

test('control: a screen that never opens a dialog is TOLD so, never a silent success', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await printOnce('never');
  await page.waitForFunction(() => document.querySelector('#actConfirm').open, null, { timeout: 15000 });
  await page.tap('#acOk');
  await btnFree(frame);
  assert.match(await flashText(frame), /could not open printing/i, 'the failure is spoken in the app');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pa-printing')), false, 'the surface is released');
  await ctx.close();
});
