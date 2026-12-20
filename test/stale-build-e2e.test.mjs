// After a deploy the page moves to the new build only when nothing is in use（部署后自动更新，只在未使用时）, in a REAL
// browser (docs/adr/0068, web/update.js, R6): the real web.mjs on a throwaway root behind a shaping proxy, the real worker
// and its offline cache, the shipped Bible and Journal, generated data only. The poll goes in short through config
// (offline.update_poll_ms), never by editing constants. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// A return to the page is played by the page's own visibilitychange with document.visibilityState set (a headless tab
// cannot be hidden); a launch is a real new page of the same browser profile.
// USER FLOWS (NEW = fails on origin/main, which reloads an idle page at any check and only shows the line at launch):
//  a. NEW  relaunch with the shell slower than the shell limit and "open last app on launch" on: the new build runs
//          within seconds with no tap, the Bible on the same chapter.
//  b.      a page hidden over a deploy, then shown: it reloads by itself to the new build, the same chapter.
//  c. NEW  the same, but the reader taps in the app before the answer: no reload; the line shows.
//  d. NEW  a page in use over a deploy (ink being written, the note open, a draft in the composer): no reload in 3 polls,
//          the line shows, every stroke reaches the node, the note stays open, the draft stays.
//  e.      the node unreachable on a return and at a launch: no reload, no loop, the cached page keeps working.
//  g. NEW  Settings names the node's build under the running one, and says so when it cannot be read.
//  h. NEW  F1 (review B1): a launch with the shell held 8 s while the reader taps and writes: either no reload (the line)
//          or a cover within about 100 ms of the last check and no tap, stroke or key reaching the old page after it.
//  i. NEW  F1: a return with a slow shell and the reader quiet: the cover comes, input on it never reaches the old page.
//  j. NEW  F1: the new page does not replace the old one within the commit limit: stopped, the line, and never a reload later.
//  k. NEW  F2 (review B2): a word typed in the Bible note and in the Journal, the page hidden and shown at once with a newer
//          build on the node: the word is on the node afterwards.
//  l. NEW  K1: the Bible note's text layer focused, the cover raised: keys typed on it reach neither the app frame nor the
//          note (WebKit kept sending them to the box focused inside the blurred frame).
// f (the node still serves the old shell after the reload: one reload, then the line, no loop) is in
// test/boot-first-e2e.test.mjs, beside the boot-first case it changes. The harness: test/helpers-stale-build.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, chromium, drawMode, textMode, putListAway } from './helpers-note-link.mjs';
import { S, node, context, witness, judgeF1, loads, footerBuild, buildBy, lineOn, why, setVisible, shell, appFrame, openIn, bibleAt, sameChapter,
  settingsLines, pen, useThePage, strokesOnDisk, notesText, JOURNAL_READY, POLL_MS } from './helpers-stale-build.mjs';

const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const SHELL_SLOW_MS = 3000;    // past the shell limit (shell_timeout_ms 2000), under the read limit an update reload waits (10000)
const SHELL_HELD_MS = 8000;    // F1 (h): longer than the shell's ready limit (offline.update_ready_ms 5000): no reload may follow a usable page
const API_SLOW_MS = 2500;      // case c: the /api/build answer comes after the reader's tap
// k: the keys' own input posts reach the shell first (a return resets the input mark; a post landing after it would stop
// the reload for the wrong reason), and the typed text still waits in the note's 200 ms commit (review B2's window).
const TYPE_GAP_MS = 80;
let N;

before(async () => { if (skip) return; N = await node(); S.browser = await chromium.launch(); });
after(async () => { if (S.browser) await S.browser.close(); if (N) await N.close(); });

test('a. NEW relaunch, the shell slower than its limit, "open last app on launch" on: the new build with no tap, the Bible on the same chapter', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), w = await shell(N, ctx);
  await w.evaluate(() => localStorage.setItem('pa_lastapp_on', '1'));
  await bibleAt(w, 18, 23);   // Psalm 23
  let kept = false;   // the prefetch keeps the Bible page of this build on the device: the launch opens it from there
  for (let i = 0; i < 150 && !kept; i++) { kept = await w.evaluate(async () => !!(await caches.match('/app/owner/bible/', { ignoreVary: true }))); if (!kept) await w.waitForTimeout(200); }
  assert.ok(kept, 'the Bible page is kept on the device');
  await w.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // this page's "app on screen" mark: the launch must not read it as a crash
  await N.deploy('b');
  N.proxy.rule = (u) => (u === '/' || u === '/index.html' ? SHELL_SLOW_MS : 0);
  const p = await ctx.newPage(), t0 = Date.now();
  p.goto(N.url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the slow shell is the case */ });
  let first = ''; for (let i = 0; i < 300 && !first; i++) { first = await footerBuild(p); if (!first) await p.waitForTimeout(50); }
  await w.close();   // open over the deploy: Playwright's WebKit gives a restarted worker an empty view of its caches (test/cache-first-e2e.test.mjs)
  assert.match(first, /^aaaaaaa/, 'the launch came from the device (the build before the deploy): the case ran (R14)');
  const b = await buildBy(p, 'b', 30000), ms = Date.now() - t0;
  console.log(`# ${ENG} a: the new build on screen ${ms} ms after the launch (shell held ${SHELL_SLOW_MS} ms), no tap; loads ${await loads(p)}`);
  assert.match(b, /^bbbbbbb/, 'the page moved to the new build by itself');
  assert.ok(ms < 20000, `within seconds (${ms} ms)`);
  assert.equal(await loads(p), 2, 'exactly one automatic reload');
  assert.equal(await lineOn(p), false, 'nothing to tap');
  await sameChapter(p, 18, 23);
  N.proxy.rule = () => 0; await ctx.close();
});

test('b. a page hidden over a deploy, then shown: it reloads by itself to the new build, on the same chapter', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  await bibleAt(p, 44, 8);   // Romans 8
  const n0 = await loads(p);
  await setVisible(p, false);
  await N.deploy('c');
  const t0 = Date.now(); await setVisible(p, true);
  const b = await buildBy(p, 'c', 20000);
  console.log(`# ${ENG} b: the new build ${Date.now() - t0} ms after the return`);
  assert.match(b, /^ccccccc/, 'the return took the new build, no tap');
  assert.equal(await loads(p), n0 + 1, 'one reload');
  assert.equal(await lineOn(p), false);
  await sameChapter(p, 44, 8);
  await ctx.close();
});

test('c, g. NEW a tap right after the return, before the answer: no reload, the line; Settings names both builds', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await bibleAt(p, 39, 5);   // Matthew 5
  await f.evaluate(() => { window.__samePage = true; });
  const n0 = await loads(p), from = await footerBuild(p);
  await setVisible(p, false);
  await N.deploy('d');
  N.proxy.rule = (u) => (u.startsWith('/api/build') ? API_SLOW_MS : 0);
  await setVisible(p, true);
  const box = await p.locator('#fr').boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);   // the reader taps the page at once
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 20000 }).catch(() => null);
  await p.waitForTimeout(2 * POLL_MS);
  const w = await why(p);
  console.log(`# ${ENG} c: line ${await lineOn(p)}; why ${w}; loads ${await loads(p)} (was ${n0})`);
  assert.equal(await loads(p), n0, 'no reload: the page is in use');
  assert.equal(await footerBuild(p), from);
  assert.equal(await f.evaluate(() => window.__samePage).catch(() => false), true, 'the same Bible page');
  assert.equal(await lineOn(p), true, 'the line offers the new build');
  N.proxy.rule = () => 0;
  const s = await settingsLines(p, /ddddddd/);
  console.log(`# ${ENG} g: ${JSON.stringify(s)}`);
  assert.ok(s.shown && s.run.includes(from), `the running build in the footer: ${s.run}`);
  assert.match(s.node, /^节点上的版本 · On the node: v.* · ddddddd.* · 尚未运行 · not running yet$/, 'the node\'s build under it, marked as not running');
  await ctx.close();
});

test('d. NEW a page in use over a deploy (ink, the note open, a draft): no reload in 3 polls, the line, every stroke on the node', { skip, timeout: 180000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await openIn(p, 'notes', JOURNAL_READY);
  await f.evaluate(() => { if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); window.__samePage = true; });
  if (await putListAway(p, f)) await p.waitForTimeout(300);
  await drawMode(f);
  await f.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  await f.waitForFunction(() => typeof curId === 'string' && curId, null, { timeout: 20000 });   // eslint-disable-line no-undef -- the note is open (WebKit can report ready a beat before)
  const id = await f.evaluate(() => curId), before = strokesOnDisk(N, id), n0 = await loads(p), from = await footerBuild(p);   // eslint-disable-line no-undef
  await p.evaluate(() => { document.querySelector('#box').value = 'a draft not yet sent'; });
  await N.deploy('e');
  let drawn = 0;
  for (const end = Date.now() + 3 * POLL_MS + 1000; Date.now() < end; drawn++) {   // writing through 3 polls
    const y = 0.2 + 0.05 * (drawn % 8);
    await pen(f, 'pointerdown', 0.2, y); for (const x of [0.3, 0.4, 0.5]) await pen(f, 'pointermove', x, y); await pen(f, 'pointerup', 0.5, y);
    await p.waitForTimeout(700);
  }
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 10000 }).catch(() => null);
  console.log(`# ${ENG} d: ${drawn} strokes over 3 polls; line ${await lineOn(p)}; loads ${await loads(p)} (was ${n0}); why ${await why(p)}`);
  assert.ok(drawn >= 5, `the pen wrote through the polls (${drawn} strokes; R14)`);
  assert.equal(await loads(p), n0, 'never reloaded while in use');
  assert.equal(await footerBuild(p), from);
  assert.equal(await lineOn(p), true, 'the poll saw the deploy: the line');
  assert.equal(await f.evaluate(() => window.__samePage && curId).catch(() => null), id, 'the note stays open, the same page');   // eslint-disable-line no-undef
  assert.equal(await p.evaluate(() => document.querySelector('#box').value), 'a draft not yet sent', 'the draft stays');
  for (let i = 0; i < 60 && strokesOnDisk(N, id) < before + drawn; i++) await p.waitForTimeout(250);
  assert.equal(strokesOnDisk(N, id), before + drawn, 'every stroke reached the node');
  await ctx.close();
});

test('e, g. the node unreachable on a return and at a launch: no reload, no loop, the cached page works; Settings says it cannot read', { skip, timeout: 180000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const from = await footerBuild(p), n0 = await loads(p);
  await setVisible(p, false);
  N.proxy.rule = () => 'drop';   // the node is gone (a cut connection), with a deploy behind it
  await N.deploy('f');
  const asked = N.proxy.log.seen.length;
  await p.evaluate(() => { window.__askedBuild = 0; const f = window.fetch; window.fetch = function (u, ...a) { if (String((u && u.url) || u).includes('/api/build')) window.__askedBuild++; return f.call(this, u, ...a); }; });
  await setVisible(p, true); await p.waitForTimeout(8000);
  const tried = N.proxy.log.seen.slice(asked).filter((k) => k.startsWith('GET /api/build')).length, js = await p.evaluate(() => window.__askedBuild);
  // The page's own asks (PAUpdate's return and polls, PASync's reachability) against what reached the proxy: the rest is
  // the browser's network layer trying a dropped connection again, not a loop in the page.
  console.log(`# ${ENG} e: return: /api/build asked by the page ${js}, seen by the proxy ${tried}; loads ${await loads(p)} (was ${n0}); why ${await why(p)}`);
  assert.ok(js <= 2 + Math.ceil(8000 / POLL_MS), `the page asks once per return, poll and drain, never in a loop (${js} in 8 s)`);
  assert.ok(tried >= 1, 'the return asked (R14: the case ran)');
  assert.equal(await loads(p), n0, 'no reload on the return');
  assert.equal(await lineOn(p), false, 'nothing known, nothing offered');
  const s = await settingsLines(p, /Cannot read/);
  assert.equal(s.node, '读不到节点的版本 · Cannot read the node\'s build', 'Settings says so; no guess');
  // A launch with the node still unreachable: the shell from the device, no reload, no loop.
  const q = await ctx.newPage();
  q.goto(N.url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the cut link is the case */ });
  let b = ''; for (let i = 0; i < 300 && !b; i++) { b = await footerBuild(q); if (!b) await q.waitForTimeout(50); }
  await p.close();
  await q.waitForTimeout(15000);
  console.log(`# ${ENG} e: launch: build ${b}; loads ${await loads(q)}; why ${await why(q)}`);
  assert.equal(b, from, 'the cached shell (the build before the deploy)');
  assert.equal(await loads(q), 1, 'no reload, no loop');
  assert.equal(await footerBuild(q), from);
  assert.equal(await q.evaluate(() => typeof openApp === 'function' && !!document.querySelector('#ver-lbl')), true, 'the page works');
  N.proxy.rule = () => 0; await ctx.close();
});

// ── F1 (docs/adr/0068, review B1): never a usable old page that then reloads. ──
test('h. NEW a launch with the shell held 8 s while the reader taps and writes: no reload, or covered at once and nothing reaches the old page', { skip, timeout: 180000 }, async () => {
  const ctx = await context(), ev = await witness(ctx), w = await shell(N, ctx);
  await w.evaluate(() => localStorage.setItem('pa_lastapp_on', '1'));
  await openIn(w, 'notes', JOURNAL_READY); await w.waitForTimeout(1000);
  await w.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });
  const from = await footerBuild(w);
  await N.deploy('1');
  N.proxy.rule = (u) => (u === '/' || u === '/index.html' ? SHELL_HELD_MS : 0);
  const p = await ctx.newPage(), t0 = Date.now();
  p.goto(N.url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the held shell is the case */ });
  let first = ''; for (let i = 0; i < 300 && !first; i++) { first = await footerBuild(p); if (!first) await p.waitForTimeout(50); }
  await w.close();
  assert.equal(first, from, 'the launch came from the device (the build before the deploy): the case ran (R14)');
  const f = await appFrame(p, JOURNAL_READY, 20000);
  assert.ok(f, 'the Journal came back at launch');
  let sent = 0;
  for (let i = 0; Date.now() - t0 < SHELL_HELD_MS + 6000; i++) { sent += await useThePage(p, (i % 5) / 5); await p.waitForTimeout(150); }
  const j = judgeF1(ev), n = await loads(p);
  console.log(`# ${ENG} h: ${sent} inputs over ${Date.now() - t0} ms; loads ${n}; why ${await why(p)}; line ${await lineOn(p)}; reloads ${j.reloads}, covered ${j.worstCoverMs} ms, replaced ${j.replacedMs} ms, blocked ${j.blocked}`);
  assert.ok(sent >= 20, `the reader used the page through the wait (${sent}; R14)`);
  assert.ok(ev.some((e) => !e.top && e.kind === 'pointerdown'), 'the app frame reported its presses: the witness sees inside it (R14)');
  assert.deepEqual(j.violations, [], 'never a usable old page that then reloads');
  if (j.reloads) assert.ok(j.worstCoverMs <= 150, `covered within about 100 ms of the last check (${j.worstCoverMs} ms)`);
  else { assert.equal(n, 1, 'no reload'); assert.equal(await lineOn(p), true, 'the line offers the new build'); }
  N.proxy.rule = () => 0; await ctx.close();
});

test('i. NEW a return with a slow shell and the reader quiet: the cover comes at the last check; a tap, a stroke or a key on it never reaches the old page', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), ev = await witness(ctx), p = await shell(N, ctx);
  const f = await openIn(p, 'notes', JOURNAL_READY);
  if (await putListAway(p, f)) await p.waitForTimeout(300);
  await drawMode(f);
  const n0 = await loads(p);
  await setVisible(p, false, true);
  await N.deploy('2');
  N.proxy.rule = (u) => (u === '/' || u === '/index.html' ? SHELL_SLOW_MS : 0);
  const t0 = Date.now(); await setVisible(p, true, true);
  while (!ev.some((e) => e.kind === 'cover' && e.t >= t0) && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 5));
  let sent = 0; for (const end = Date.now() + 1500; Date.now() < end;) sent += await useThePage(p, Math.random());
  const b = await buildBy(p, '2', 20000), j = judgeF1(ev);
  console.log(`# ${ENG} i: the new build ${Date.now() - t0} ms after the return (shell held ${SHELL_SLOW_MS} ms); reloads ${j.reloads}; covered ${j.worstCoverMs} ms and replaced ${j.replacedMs} ms after the last check; ${sent} inputs, ${j.blocked} taken by the cover`);
  assert.match(b, /^2222222/, 'the return took the new build');
  assert.equal(await loads(p), n0 + 1, 'one reload');
  assert.equal(j.reloads, 1, 'the witness saw the last check and the reload (R14)');
  assert.deepEqual(j.violations, [], 'nothing reached the old page after its last check');
  assert.ok(j.worstCoverMs <= 150, `covered within about 100 ms (${j.worstCoverMs} ms)`);
  N.proxy.rule = () => 0; await ctx.close();
});

test('j. NEW the new page does not replace the old one within the commit limit: the navigation is stopped, the cover goes, the line shows, no reload later', { skip, timeout: 150000 }, async () => {
  const M = await node({ update_commit_ms: 1 });   // 1 ms: the limit runs out before any navigation can commit
  try {
    const ctx = await context(), ev = await witness(ctx), p = await shell(M, ctx);
    await bibleAt(p, 18, 1, false);
    const n0 = await loads(p), from = await footerBuild(p);
    await setVisible(p, false, true); await M.deploy('3'); await setVisible(p, true, true);
    await p.waitForTimeout(12000);
    const j = judgeF1(ev), line = await lineOn(p), n = await loads(p);
    console.log(`# ${ENG} j: checks ${ev.filter((e) => e.kind === 'check').length}; loads ${n} (was ${n0}); line ${line}; reloads ${j.reloads}`);
    assert.ok(ev.some((e) => e.kind === 'check'), 'the reload by itself was decided (R14)');
    assert.deepEqual(j.violations, [], 'never a line and then a reload');
    if (n === n0) { assert.equal(line, true, 'stopped: the line offers the new build'); assert.equal(await footerBuild(p), from); assert.equal(await p.evaluate(() => !document.getElementById('updCover')), true, 'the cover is gone: the page works'); }
    else assert.match(await footerBuild(p), /^3333333/, 'it committed first: the new build, once');
    await ctx.close();
  } finally { await M.close(); }
});

// ── F2 (docs/adr/0068, review B2): a word typed just before the page is hidden reaches the node. ──
for (const [name, slug, digit] of [['the Bible note', 'bible', '4'], ['the Journal', 'notes', '5'], ['the Journal (every document hidden)', 'notes', '6']]) {
  test(`k. NEW ${name}: a word typed, the page hidden and shown at once with a newer build on the node: the word is on the node`, { skip, timeout: 150000 }, async () => {
    const ctx = await context(), p = await shell(N, ctx);
    let f;
    if (slug === 'bible') { f = await bibleAt(p, 42, 3, false); await f.locator('#top-note').click(); }   // John 3, its note
    else { f = await openIn(p, 'notes', JOURNAL_READY); if (await putListAway(p, f)) await p.waitForTimeout(300); }
    await textMode(f); await f.locator('.pan-textlayer').click();
    await N.deploy(digit);
    const word = `typed${digit}x${Date.now()}`, dir = slug === 'bible' ? N.bibleNotes : N.notes, n0 = await loads(p);
    await p.keyboard.type(word); await p.waitForTimeout(TYPE_GAP_MS);
    await setVisible(p, false, digit === '6'); await setVisible(p, true, digit === '6');   // at once: inside the note's 200 ms commit wait
    let on = false; for (let i = 0; i < 80 && !on; i++) { on = notesText(dir).includes(word); if (!on) await p.waitForTimeout(250); }
    console.log(`# ${ENG} k ${name}: the word on the node ${on}; loads ${await loads(p)} (was ${n0}); why ${await why(p)}; line ${await lineOn(p)}`);
    assert.equal(on, true, 'the typed word reached the node');
    await ctx.close();
  });
}

// ── K1 (docs/adr/0068 item 7): the cover takes the keys from a box focused inside the app frame. ──
test('l. NEW the Bible note text layer focused, the cover raised: keys typed on it reach neither the frame nor the note', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(N, ctx);
  const f = await bibleAt(p, 42, 4, false); await f.locator('#top-note').click();   // John 4, its note
  await textMode(f); await f.locator('.pan-textlayer').click();
  await f.evaluate(() => { window.__keys = 0; window.addEventListener('keydown', () => { window.__keys++; }, true); });
  const text = () => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
  await p.keyboard.type('q'); await p.waitForTimeout(400);
  const k0 = await f.evaluate(() => window.__keys), t0 = await text();
  assert.equal(k0, 1, 'before the cover a key reaches the note: the text layer has the focus (R14)');
  assert.ok(t0.includes('q'), 'the control key is in the note (R14)');
  await p.evaluate(() => updCover(true));   // eslint-disable-line no-undef -- the shell's cover, as updAutoReload raises it
  const on = await p.evaluate(() => document.activeElement && document.activeElement.id);
  await p.keyboard.type('zz'); await p.waitForTimeout(600);   // past the note's 200 ms commit
  const k1 = await f.evaluate(() => window.__keys), t1 = await text();
  console.log(`# ${ENG} l: shell focus on ${on}; keys in the frame ${k1 - k0} after the cover; note text unchanged ${t1 === t0}`);
  assert.equal(k1 - k0, 0, 'no key reached the app frame under the cover');
  assert.equal(t1, t0, 'the note text is unchanged');
  assert.equal(on, 'updCover', 'the cover holds the focus (how: web/update.js updCover)');
  await p.evaluate(() => updCover(false));   // eslint-disable-line no-undef
  await ctx.close();
});
