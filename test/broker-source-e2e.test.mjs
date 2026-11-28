// A reply only from the shell · 只接受外壳的回复 (GPT review 2026-11-28), in a real browser (R6).
// The broker's ids are a counter ('pa1', …). Another frame on the shell page (a 试用 · Try it preview runs
// agent-written code; a sibling app) can reach an open app through parent.frames and post {pa:'res', id:'pa1'}
// first. Here the "shell" frames an app (sandboxed, opaque, as the shell does) and an attacker frame beside it;
// the app's PA.req must get the shell's answer, never the attacker's. No Playwright: FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BROKER = fs.readFileSync(path.join(ROOT, 'web', 'broker.inline.html'), 'utf8');
let browser;
before(async () => { if (!skip) browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); });

const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const APP = `${BROKER}<script>PA.req('data', { path: 'a.json' }).then((r) => { document.title = r.text; });</script>`;
// The attacker posts the guessed reply to the app frame as soon as it can, and again and again.
const EVIL = `<script>setInterval(() => { try { parent.frames[0].postMessage({ pa: 'res', id: 'pa1', ok: true, text: 'SPOOF' }, '*'); } catch (_) { /* not there yet */ } }, 5);</script>`;
// The shell answers the app's request after a pause, so the attacker has every chance to come first.
const SHELL = `<!doctype html><body><iframe id="app" sandbox="allow-scripts" srcdoc="${attr(APP)}"></iframe>
  <iframe id="evil" sandbox="allow-scripts" srcdoc="${attr(EVIL)}"></iframe>
  <script>addEventListener('message', (e) => { const m = e.data; if (!m || m.pa !== 'req') return;
    setTimeout(() => e.source.postMessage({ pa: 'res', id: m.id, ok: true, text: 'REAL' }, '*'), 300);
    window.asked = (window.asked || 0) + 1; });</script></body>`;

test('an app frame takes the shell\'s reply, not a guessed one from another frame', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(SHELL);
    const app = page.frames().find((f) => f.parentFrame() === page.mainFrame() && f !== page.mainFrame());
    await page.waitForFunction(() => window.asked === 1, null, { timeout: 10000 });
    await app.waitForFunction(() => document.title !== '', null, { timeout: 10000 });
    assert.equal(await app.evaluate(() => document.title), 'REAL');
  } finally { await page.close(); }
});
