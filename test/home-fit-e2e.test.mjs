// 主页在每个宽度都整齐 · The home fits at every width (R6), a real browser on a throwaway DEMO node (no live data,
// no session on try.superelf.app). Owner 2026-11-27 (2000px desktop Chrome, v5.38.3): the language tip ran off
// the right edge and read as cut text; the iPhone date had no year; the disclaimer showed both languages (its
// live text is English-first, which PALang did not split). Checks per width, in 中文 and English: every overlay
// fits (test/helpers-visual.mjs), the date line carries the year, the disclaimer is one language.
// The harness engine (`chromium` export): Chromium at 390/820/1280/1920/2000; PA_E2E_ENGINE=webkit (iPhone Safari's
// engine, CI's macOS job) at 390x844. PA_SHOTS=<dir> saves pictures.
// [webkit-ci] CI's macOS WebKit job runs this file (test/ci-webkit-select.test.mjs pins it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { assertFits, tipCovers } from './helpers-visual.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.PA_SHOTS || '';
// The live demo's wording, English first (as try.superelf.app serves it).
const NOTICE = "AI answers come from third-party cloud models (Ollama). Don't enter sensitive personal information. · AI 回答来自第三方云端模型（Ollama），请勿输入敏感个人信息。";
const DEMO = { enabled: true, auth: { required: false }, ai_calls_per_user_per_day: 80, ai_calls_per_ip_per_day: 800, new_users_per_ip_per_day: 50,
  app_builds_per_user_per_day: 20, user_disk_mb: 20, total_disk_gb: 5, notice: NOTICE };
const ENGINE = chromium && typeof chromium.name === 'function' ? chromium.name() : 'chromium';
const ALL = [[390, 844], [820, 1180], [1280, 800], [1920, 1080], [2000, 1100]];
const WIDTHS = (ENGINE === 'webkit' ? ALL.slice(0, 1) : ALL).map(([w, h]) => [ENGINE, w, h]);
// Short screens (R13 review 2026-12-13): an iPhone in-app browser with its toolbars (390x664), a small phone (375x560),
// landscape phones (844x390, 667x375), a short laptop (1024x600). There every spot near the ⋯ covered a tile or the
// greeting, and the ⋯ tip sat on "Hi — welcome to ...". WebKit (iPhone Safari's engine) runs 390x844 and 390x664.
const SHORT = [[390, 664], [375, 560], [844, 390], [667, 375], [1024, 600]];
const COVER = (ENGINE === 'webkit' ? [[390, 844], [390, 664]] : [...ALL.filter(([w]) => w !== 2000), ...SHORT]).map(([w, h]) => [ENGINE, w, h]);
const YEAR = String(new Date().getFullYear());
let port, root, web, oport, oroot, oweb; const browsers = {};

before(async () => {
  if (skip) return;
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port);
  oport = await freePort(); oroot = mkWebRoot({ port: oport });   // a signed-in account: the home shows the date line
  fs.cpSync(path.join(REPO, 'workspace.example', 'apps'), path.join(oroot, 'workspace', 'apps'), { recursive: true });
  oweb = startWeb(oroot); await waitReady(oport);
  browsers[ENGINE] = await chromium.launch();
});
after(async () => { for (const b of Object.values(browsers)) await b.close(); if (web) await stopWeb(web); if (root) rmTemp(root); if (oweb) await stopWeb(oweb); if (oroot) rmTemp(oroot); });

const CAM_TIP = 'tip:main-chat-camera';   // web/shell-cam.js
const CAM_NEAR_PX = 24;   // the tip's top below 📷's bottom: the ring's own padding (about 7px) + GAP_PX 6 in web/tips.inline.html, with slack
// A tip sits NEAR its control (press audit 2026-12-14: at 390x844 the ⋯ tip sat at the bottom of the screen, about 640 px
// from ⋯). The gap between the tip's box and its anchor's box: the header's room (header bottom − ⋯ bottom, ~10 px) + GAP_PX
// 6 + slack; TEXT_NEAR_PX (56) in web/tips.inline.html is the most text alone may push it, so 96 leaves both with room.
const TIP_NEAR_PX = 96;
// Each tip's registered anchor, recorded by wrapping PATips.register as the page defines it (a test-only trap, no product hook).
const recordAnchors = () => { let real; Object.defineProperty(window, 'PATips', { configurable: true, get: () => real, set(v) {
  real = v; window.__tipAnchors = {}; const reg = v.register; v.register = (o) => { if (o && o.id) window.__tipAnchors[o.id] = o.anchor; return reg(o); }; } }); };
const tipGap = (page, id) => page.evaluate((id) => { const a0 = window.__tipAnchors && window.__tipAnchors[id];
  const el = typeof a0 === 'function' ? a0() : typeof a0 === 'string' ? document.querySelector(a0) : a0; if (!el) return null;
  const t = document.querySelector('.pat-tip').getBoundingClientRect(), a = el.getBoundingClientRect();
  return { gap: Math.round(Math.max(t.top - a.bottom, a.top - t.bottom, t.left - a.right, a.left - t.right, 0)), tip: Math.round(t.top), anchor: Math.round(a.bottom) }; }, id);
const ownerSession = async () => (await (await fetch(`http://127.0.0.1:${oport}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: OWNER_TOKEN }) })).json()).token;

// Dismiss the tips ahead of the language tip (one shows at a time), so the ⋯ tip itself is measured.
async function toLangTip(page) {
  await waitFor(() => page.evaluate(() => !!window.PATips && !!PATips.current()).catch(() => false), 'a first-use tip');
  // After a dismissal the next tip comes when the tips queue is idle, which on a slow runner is later than a fixed wait
  // (CI 2026-12-12: none on screen yet, so the check read null). Each step waits for the queue and for the next tip.
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => PATips.current()) === 'tip:lang-switch') break;
    await page.evaluate(async () => { PATips.dismiss(); await PATips.whenIdle(); });
    await waitFor(() => page.evaluate(() => !!PATips.current()).catch(() => false), 'the next first-use tip', { timeoutMs: 5000 });
  }
  assert.equal(await page.evaluate(() => PATips.current()), 'tip:lang-switch', 'the language tip is on screen');
  await page.waitForTimeout(300);   // its fade
}

for (const [engine, w, h] of WIDTHS) for (const locale of ['en-US', 'zh-CN']) {
  test(`${engine} ${w}px ${locale}: the ⋯ tip fits, the date has the year, the disclaimer is one language`, { skip, timeout: 90000 }, async () => {
    const c = await browsers[engine].newContext({ viewport: { width: w, height: h }, locale, hasTouch: w < 500 });
    try {
      const page = await c.newPage(); await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForSelector('#hStart .st');
      await toLangTip(page);
      await assertFits(page, `${engine} ${w} ${locale}`);
      const tip = await page.evaluate(() => { const t = document.querySelector('.pat-tip'), r = t.getBoundingClientRect(), a = document.querySelector('#hmore').getBoundingClientRect();
        return { right: r.right, left: r.left, W: document.documentElement.clientWidth, aRight: a.right, text: t.innerText }; });
      assert.ok(tip.right <= tip.W - 8 + 0.5 && tip.left >= 8 - 0.5, `the tip keeps an 8px margin: ${JSON.stringify(tip)}`);
      assert.ok(tip.right <= tip.aRight + 0.5, 'a right-side anchor: the tip grows inward, not past the ⋯ button');
      assert.ok(!/[⋯…]\s*✕?\s*$/.test(tip.text.replace('✕', '').trim()), `the text does not end in an ellipsis-like ⋯: ${tip.text}`);
      const notice = await page.evaluate(() => document.querySelector('#hNotice').innerText.trim());
      assert.ok(notice.length > 0, 'the disclaimer shows');
      if (locale === 'en-US') assert.doesNotMatch(notice, /[一-鿿]/, `English only: ${notice}`);
      else assert.doesNotMatch(notice, /[A-Za-z]{4,} [a-z]{3,}/, `中文 only: ${notice}`);
      assert.ok(!notice.includes(' · '), 'no joined pair');
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `home-${engine}-${w}-${locale}.png`) }); }
    } finally { await c.close(); }
  });
}

for (const [engine, w, h] of WIDTHS.filter(([, w]) => w === 390 || w === 1280)) for (const [locale, want] of [['en-US', `, ${YEAR}`], ['zh-CN', `${YEAR}年`]]) {
  test(`${engine} ${w}px ${locale}: a signed-in home's date line carries the year; the ⋯ tip fits`, { skip, timeout: 90000 }, async () => {
    const sess = await ownerSession();
    const c = await browsers[engine].newContext({ viewport: { width: w, height: h }, locale, hasTouch: w < 500 });
    try {
      await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* no storage: the test fails on the date below */ } }, sess);
      const page = await c.newPage(); await page.goto(`http://127.0.0.1:${oport}/`);
      await page.waitForSelector('#hStart .st');
      const date = await page.evaluate(() => document.querySelector('#hHello .en').innerText.trim());
      assert.ok(date.includes(want), `the date carries the year (${want}): ${date}`);
      await page.evaluate((u) => fetch('/api/profile', { method: 'PUT', headers: { authorization: 'Bearer ' + u, 'content-type': 'application/json' }, body: JSON.stringify({ tipsSeen: [] }) }), sess);
      await toLangTip(page);
      await assertFits(page, `owner ${engine} ${w} ${locale}`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `owner-${engine}-${w}-${locale}.png`) });
    } finally { await c.close(); }
  });
}

// 提示不挡字，贴着它的按钮 · Owner iPhone v5.68.12 (try.superelf.app, signed out): the 📷 tip sat on the demo's privacy line, 85px
// from the camera, touching the tiles. Every home tip, one at a time, covers no other text and no control; the 📷 tip shows
// right under 📷 for a signed-in owner (the ring makes room) and not at all on the demo, whose node refuses uploads.
for (const [engine, w, h] of COVER) for (const who of ['guest', 'owner']) {
  test(`${engine} ${w}x${h} ${who}: no home tip covers text or a control; the 📷 tip sits under 📷 (owner) or is absent (demo)`, { skip, timeout: 90000 }, async () => {
    const c = await browsers[engine].newContext({ viewport: { width: w, height: h }, locale: 'en-US', colorScheme: 'dark', hasTouch: w < 500 });
    try {
      if (who === 'owner') {
        const sess = await ownerSession();
        await fetch(`http://127.0.0.1:${oport}/api/profile`, { method: 'PUT', headers: { authorization: 'Bearer ' + sess, 'content-type': 'application/json' }, body: JSON.stringify({ tipsSeen: [] }) });
        await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* no storage: no session, the tip count below fails */ } }, sess);
      }
      await c.addInitScript(recordAnchors);
      const page = await c.newPage(); await page.goto(`http://127.0.0.1:${who === 'owner' ? oport : port}/`);
      await page.waitForSelector('#hStart .st');
      const ids = [];
      for (let i = 0; i < 6; i++) {
        const id = await page.waitForFunction(() => window.PATips && PATips.current(), null, { timeout: 6000 }).then((x) => x.jsonValue(), () => null);
        if (!id) break;
        ids.push(id); await page.waitForTimeout(300);   // its fade, and any re-place
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `tip-${engine}-${w}x${h}-${who}-${id.replace(/[^a-z0-9-]/gi, '_')}.png`) }); }
        assert.deepEqual(await tipCovers(page), [], `${engine} ${w} ${who}: ${id} covers nothing`);
        const g = await tipGap(page, id); assert.ok(g, `${id}: its anchor was recorded and is on the page`);
        assert.ok(g.gap <= TIP_NEAR_PX, `${engine} ${w}x${h} ${who}: ${id} sits near its control (gap ${g.gap} px > ${TIP_NEAR_PX}: ${JSON.stringify(g)})`);
        if (id === CAM_TIP) {
          const g = await page.evaluate(() => { const t = document.querySelector('.pat-tip').getBoundingClientRect(), a = document.querySelector('#cam').getBoundingClientRect();
            return { below: t.top - a.bottom, overX: Math.min(t.right, a.right) - Math.max(t.left, a.left) }; });
          assert.ok(g.below >= 0 && g.below <= CAM_NEAR_PX, `the 📷 tip is right under the camera: ${JSON.stringify(g)}`);
          assert.ok(g.overX > 0, `the 📷 tip sits under the camera, not off to its side: ${JSON.stringify(g)}`);
          if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `cam-tip-${engine}-${w}-${who}.png`) }); }
        }
        // Read in the same task as the dismissal: the next tip (one frame later) may make room again.
        const kept = await page.evaluate(async () => { PATips.dismiss(); const m = [document.querySelector('#homeForm').style.marginBottom, document.querySelector('header').style.marginBottom];
          await PATips.whenIdle(); return m; });
        assert.deepEqual(kept, ['', ''], `${id}: the ring's and the header's room are given back once the tip goes`);
      }
      if (who === 'guest') {
        assert.ok(!ids.includes(CAM_TIP), `no 📷 tip on the demo: ${ids}`);
        assert.equal(await page.locator('#cam').count(), 0, 'no camera on the demo: its node refuses /api/upload');
        assert.ok(ids.includes('tip:home-more'), `CONTROL: the demo home did show its ⋯ tip, however short the screen: ${ids}`);
      } else {
        assert.equal(ids[0], CAM_TIP, `the owner sees the 📷 tip first: ${ids}`);
      }
    } finally { await c.close(); }
  });
}

// 滚动时提示不挡字 · R13 review 2026-12-13: scrolling the home gave the header's room back (text scrolled up under the header
// is clipped by #emptyState and invisible, yet it was counted as covered), the content jumped 64px and the ⋯ tip sat on the
// greeting, the demo line or the privacy line. While a header-room tip shows, a 30px wheel scroll and a scroll to the end keep
// the room, keep the scroller where it was, and the tip covers no visible text or control.
const SCROLL = (ENGINE === 'webkit' ? [[390, 664]] : [[390, 664], [320, 568]]).map(([w, h]) => [ENGINE, w, h]);
for (const [engine, w, h] of SCROLL) for (const who of ['guest', 'owner']) {
  test(`${engine} ${w}x${h} ${who}: scrolling the home keeps the header's room and the tip off visible text`, { skip, timeout: 90000 }, async () => {
    const c = await browsers[engine].newContext({ viewport: { width: w, height: h }, locale: 'en-US', hasTouch: false });
    try {
      if (who === 'owner') {
        const sess = await ownerSession();
        await fetch(`http://127.0.0.1:${oport}/api/profile`, { method: 'PUT', headers: { authorization: 'Bearer ' + sess, 'content-type': 'application/json' }, body: JSON.stringify({ tipsSeen: [] }) });
        await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* no storage: no session, the room count below fails */ } }, sess);
      }
      const page = await c.newPage(); await page.goto(`http://127.0.0.1:${who === 'owner' ? oport : port}/`);
      await page.waitForSelector('#hStart .st');
      const state = () => page.evaluate(() => ({ room: document.querySelector('header').style.marginBottom,
        top: Math.round(document.querySelector('#emptyState').getBoundingClientRect().top), id: PATips.current() }));
      const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 100)))));
      let roomed = 0;
      for (let i = 0; i < 6; i++) {
        const id = await page.waitForFunction(() => window.PATips && PATips.current(), null, { timeout: 6000 }).then((x) => x.jsonValue(), () => null);
        if (!id) break;
        await page.waitForTimeout(300);
        const s0 = await state();
        if (s0.room) {
          roomed++;
          const box = await page.locator('#emptyState').boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height - 2, 40));
          await page.mouse.wheel(0, 30); await settle();
          assert.ok(await page.evaluate(() => document.querySelector('#emptyState').scrollTop) > 0, `CONTROL: the home scrolled at ${w}x${h}`);
          assert.deepEqual(await state(), s0, `${id}: a 30px scroll keeps the header's room and the scroller's top`);
          assert.deepEqual(await tipCovers(page), [], `${id}: after a 30px scroll the tip covers nothing visible`);
          await page.evaluate(() => { const e = document.querySelector('#emptyState'); e.scrollTop = e.scrollHeight; }); await settle();
          assert.deepEqual(await state(), s0, `${id}: a scroll to the end keeps the room and the scroller's top`);
          assert.deepEqual(await tipCovers(page), [], `${id}: at the end the tip covers nothing visible`);
          if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `scroll-${engine}-${w}x${h}-${who}-${id.replace(/[^a-z0-9-]/gi, '_')}.png`) }); }
          await page.evaluate(() => { document.querySelector('#emptyState').scrollTop = 0; }); await settle();
          assert.deepEqual(await state(), s0, `${id}: back at the top nothing moved`);
        }
        await page.evaluate(async () => { PATips.dismiss(); await PATips.whenIdle(); });
      }
      assert.ok(roomed > 0, `CONTROL: at ${w}x${h} a ${who} tip did make room under the header`);
    } finally { await c.close(); }
  });
}

// 控件移动时提示跟着走 · ANCHOR_MOVED (press audit 2026-12-14): the home docks the composer row (📷 in it) into its ask ring by
// moving the node, at the same size, so no resize fires; the 📷 tip stayed by the old spot, 431px from 📷 on an iPad. Here the
// row is moved by hand while the tip shows (to just under the header), and the tip must follow it. CONTROL (R14): 📷 really moved.
test(`${ENGINE} 390x844 owner: a tip follows its control when the page moves the control (no resize)`, { skip, timeout: 90000 }, async () => {
  const c = await browsers[ENGINE].newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', hasTouch: true });
  try {
    const sess = await ownerSession();
    await fetch(`http://127.0.0.1:${oport}/api/profile`, { method: 'PUT', headers: { authorization: 'Bearer ' + sess, 'content-type': 'application/json' }, body: JSON.stringify({ tipsSeen: [] }) });
    await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* no storage: no session, the tip wait below fails */ } }, sess);
    await c.addInitScript(recordAnchors);
    const page = await c.newPage(); await page.goto(`http://127.0.0.1:${oport}/`);
    await page.waitForSelector('#hStart .st');
    await page.waitForFunction((id) => window.PATips && PATips.current() === id, CAM_TIP, { timeout: 6000 });
    await page.waitForTimeout(300);
    const g0 = await tipGap(page, CAM_TIP); assert.ok(g0 && g0.gap <= TIP_NEAR_PX, `first placed by 📷: ${JSON.stringify(g0)}`);
    await page.evaluate(() => document.querySelector('header').after(document.querySelector('#frow')));   // moved, same size
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 100)))));
    const g1 = await tipGap(page, CAM_TIP);
    assert.ok(Math.abs(g1.anchor - g0.anchor) > 100, `CONTROL: 📷 moved (${g0.anchor} -> ${g1.anchor})`);
    assert.ok(g1.gap <= TIP_NEAR_PX, `the 📷 tip followed 📷: ${JSON.stringify(g1)}`);
  } finally { await c.close(); }
});
