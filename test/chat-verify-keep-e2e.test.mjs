// 校验 · Verify is kept after a reload, in the Bible and the Journal (press-every-control 2026-12-13, 12 of 12 runs back to
// ☐). Both keep their scope→thread pointers through getConvoId, with no opts.persist, and web/chat-ui.inline.html
// saveVerify() returned at once without it: the toggle lived for the session only. It is now this app's account pref
// (appPrefs[slug].verify, PAAppPrefs), like the drawer's sort. Real web.mjs on a throwaway root, the shipped apps, a real
// tap, a full page reload. PA_E2E_ENGINE=webkit runs it in iPhone/iPad Safari's engine. PA_SHOTS=<dir> saves pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const OPEN_MS = 60000;   // a cold app frame on a loaded runner; guessed, a pass is not slowed
// The Ask AI control a reader taps in each app (Bible top bar; the Journal's header ✨).
const APPS = [['bible', '#top-ai'], ['notes', '.pan-top .pan-hask']];
const SIZES = [[820, 1180], [390, 844]];
let port, root, web, browser;

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const slug of ['bible', 'notes']) {
    const d = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(d, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', slug, f), path.join(d, f));
  }
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

async function appFrame(page, slug) {
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });
  await page.evaluate((s) => openApp(UID, s, s), slug);   // eslint-disable-line no-undef -- the shell's own globals
  let fr = null;
  await waitFor(async () => { fr = await (await page.$('#fr')).contentFrame(); return !!fr && await fr.evaluate(() => !!window.PAAppPrefs).catch(() => false); }, `${slug} frame`, { timeoutMs: OPEN_MS });
  // Text-first Bible can show verses before annotations load. Ask waits for their conversation IDs.
  if (slug === 'bible') await fr.waitForFunction(() => typeof _booted !== 'undefined' && _booted && !ANN_LOADING, null, { timeout: OPEN_MS });
  return fr;
}
// Open Ask AI by its control, as a reader does, and return the visible Verify pill.
async function verifyPill(fr, sel) {
  await fr.evaluate(() => { if (window.PATips) document.querySelectorAll('.pat-tip').forEach((e) => e.remove()); });
  // The Journal's ✨ sits in its top bar; with the float bar (the default) the ⋯ menu brings the top bar back first,
  // as test/phone-chat-notes-e2e.test.mjs does.
  if (sel.includes('pan-hask')) {
    await fr.locator('.panf-more').first().waitFor({ timeout: OPEN_MS });
    await fr.evaluate(() => { if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); });   // the shell's app bar stays put
    await fr.locator('.panf-more').first().click(); await fr.locator('.panf-menu [data-panf=top]').click();
    await fr.waitForFunction((s) => { const b = document.querySelector(s); if (!b) return false; const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height > 0; }, sel); }
  await fr.locator(sel).first().click();
  const pill = fr.locator('.pac-vfy:visible').first();
  await pill.waitFor({ timeout: OPEN_MS });
  return pill;
}

// On or off by the pill's state class (renderVerify): PALang shows one language of the label, so its text varies.
const on = (pill) => pill.evaluate((b) => b.classList.contains('on'));

for (const [w, h] of SIZES) {
  for (const [slug, ask] of APPS) {
    test(`${slug} ${w}x${h}: a tapped Verify is still ☑ after a reload, and ☐ again after a second tap and reload`, { skip, timeout: 4 * OPEN_MS }, async () => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
      const page = await ctx.newPage();
      try {
        await page.goto(`http://127.0.0.1:${port}/`);
        let fr = await appFrame(page, slug); let pill = await verifyPill(fr, ask);
        assert.equal(await on(pill), false, 'a fresh app starts off');
        await pill.click();
        assert.equal(await on(pill), true, 'the tap turns it on');
        await fr.evaluate(() => PAAppPrefs.whenIdle());
        for (const [want, label] of [[true, 'kept on'], [false, 'kept off']]) {
          await page.reload();
          fr = await appFrame(page, slug); pill = await verifyPill(fr, ask);
          await waitFor(async () => await on(pill) === want, `${label} after the reload`);
          if (SHOTS && label === 'kept on') await page.screenshot({ path: path.join(SHOTS, `verify-${slug}-${w}.png`) });
          if (label === 'kept on') { await pill.click(); await fr.evaluate(() => PAAppPrefs.whenIdle()); }
        }
      } finally { await ctx.close(); }
    });
  }
}
