// 浮动工具栏 · The Journal as a bare page with a floating toolbar (owner 2026-12-07), in a REAL browser: the shell,
// the Journal (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node).
// Pins: the page opens bare (title bar hidden, no band); the title bar shown from ⋯ OVERLAYS the page (the page
// does not move); the Draw and Text rows in the owner's order with 44 px targets; minimise / expand; a drag stays in
// the viewport and is remembered per device; the pen popover is colour + size only; ⚙ holds the set-once
// switches (no "Disable swipe" switch any more); the one-time tip, 中文 first, beside the toolbar.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// The visible controls of the bar, left to right then top to bottom (a phone wraps the Text row), by a stable name.
const barRow = (f) => f.evaluate(() => {
  const name = (b) => b.classList.contains('panf-photo') ? 'photo' : b.classList.contains('panf-grip') ? 'grip' : b.classList.contains('panf-mode') ? 'mode' : b.classList.contains('panf-more') ? 'more' : b.classList.contains('panf-scroll') ? 'scroll' : b.classList.contains('pan-inkbtn') ? 'colour'
    : b.dataset.ink || ['width','helpink','falign','fcheck'].find(k=>b.classList.contains('pan-'+k)) || b.dataset.tool || b.dataset.cmd || b.dataset.step || (b.classList.contains('pan-fbox') ? 'box' : b.classList.contains('pan-flink') ? 'link' : b.classList.contains('pan-fstyle') ? 'style'
      : b.classList.contains('pan-undo') || b.classList.contains('pan-fmtundo') ? 'undo' : b.classList.contains('pan-redo') || b.classList.contains('pan-fmtredo') ? 'redo'
      : ['prev', 'next', 'add', 'delpage'].find((k) => b.classList.contains('pan-' + k)) || b.className);
  const all = [...document.querySelectorAll('.panf button, .panf select, .panf input')].filter((b) => b.getClientRects().length && getComputedStyle(b).display !== 'none');
  const r = all.map((b) => ({ n: name(b), r: b.getBoundingClientRect() })).sort((a, b) => (Math.round(a.r.top / 20) - Math.round(b.r.top / 20)) || (a.r.left - b.r.left));
  return { names: r.map((x) => x.n), small: r.filter((x) => x.r.width < 44 || x.r.height < 44).map((x) => x.n),
    out: r.filter((x) => x.r.left < 0 || x.r.top < 0 || x.r.right > innerWidth || x.r.bottom > innerHeight).map((x) => x.n) };
});
const pageTop = (f) => f.evaluate(() => Math.round(document.querySelector('.pan-pageInner').getBoundingClientRect().top - document.querySelector('.pan-stage').getBoundingClientRect().top));
const topBar = (f) => f.evaluate(() => { const t = document.querySelector('.pan-top'), r = t.getBoundingClientRect(); return { bottom: Math.round(r.bottom), top: Math.round(r.top), inert: t.inert }; });
const menuPick = async (f, k) => { await f.locator('.panf-more').click(); await f.locator(`.panf-menu [data-panf=${k}]`).click(); await f.page().waitForTimeout(300); };
const noTips = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));

for (const [label, viewport] of [['phone 390', { width: 390, height: 844 }], ['desktop 1280', { width: 1280, height: 800 }]]) {
  test(`${label}: a bare page, the overlay title bar, the Draw / Text rows, minimise`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext({ viewport, ...(viewport.width < 600 ? { hasTouch: true } : {}) }); const p = await ctx.newPage();
    const frame = await openJournal(p); await noTips(frame);
    let t = await topBar(frame);
    assert.ok(t.bottom <= 1 && t.inert, `the title bar is hidden at open (${JSON.stringify(t)})`);
    assert.equal(await pageTop(frame), 0, 'no band: the page starts at the top');
    let row = await barRow(frame);
    // The Scroll / Flip switch, ‹ › and trash (desktop with a mouse: ‹ › moved out of ⋯, owner 2026-12-17); ＋ stays a ⋯ row.
    const PG = ['scroll', 'prev', 'next', 'delpage'];
    assert.deepEqual(row.names, viewport.width < 600 ? ['grip', 'mode', 'pen', 'erase', 'colour', 'photo', 'undo', 'more']
      : ['grip', 'mode', 'pen', 'highlighter', 'erase', 'select', 'colour', '#c1121f', '#2f6fed', '#141414', 'width', 'helpink', 'photo', 'undo', 'redo', ...PG, 'more'], 'Draw, in the owner\'s order (2026-12-08)');
    assert.deepEqual(row.small, [], '44 px targets'); assert.deepEqual(row.out, [], 'inside the viewport');
    const mb = await frame.evaluate(() => { const b = document.querySelector('.panf-mode'), pen = document.querySelector('.panf [data-tool=pen]');
      return { swap: !!b.querySelector('svg.panf-swap'), same: b.innerHTML === pen.innerHTML, label: b.getAttribute('aria-label') }; });
    assert.ok(mb.swap && !mb.same, 'the mode switch has its own pen ⇄ T glyph, not the Pen button\'s icon');
    assert.match(mb.label, /切换到文字|Switch to Text/, 'in Draw its label names the mode a tap switches to: Text');

    await menuPick(frame, 'top');
    t = await topBar(frame);
    assert.ok(t.top >= 0 && !t.inert && t.bottom > 30, `shown from ⋯ (${JSON.stringify(t)})`);
    assert.equal(await pageTop(frame), 0, 'shown, it OVERLAYS: the page did not move');
    await menuPick(frame, 'top');
    t = await topBar(frame); assert.ok(t.bottom <= 1, 'hidden again'); assert.equal(await pageTop(frame), 0, 'and still no band');

    await frame.locator('.panf-mode').click();
    await frame.waitForFunction(() => document.querySelector('.panf').dataset.mode === 'text');
    row = await barRow(frame);
    // A phone keeps the Text row to one row: S and link wait in ⋯ → 更多格式 (note-float-followups-e2e pins that).
    assert.deepEqual(row.names, viewport.width < 600 ? ['grip', 'mode', 'box', 'bold', 'italic', 'photo', 'undo', 'more']
      : ['grip', 'mode', 'box', 'bold', 'italic', 'underline', 'strikeThrough', 'link', 'style', '-1', '1', 'insertUnorderedList', 'insertOrderedList', 'fcheck', 'falign', 'outdent', 'indent', 'photo', 'undo', 'redo', ...PG, 'more'], 'Text, in the owner\'s order');
    assert.deepEqual(row.small, []); assert.deepEqual(row.out, []);
    assert.match(await frame.evaluate(() => document.querySelector('.panf-mode').getAttribute('aria-label')), /切换到手写|Switch to Draw/, 'in Text it names Draw');
    assert.equal(await frame.evaluate(() => document.querySelector('.panf-mode').dataset.on), 'text');
    await frame.locator('.panf-mode').click();
    await frame.waitForFunction(() => document.querySelector('.panf').dataset.mode === 'draw');

    const full = (await barRow(frame)).names.length;
    await frame.locator('.panf-grip').click(); await p.waitForTimeout(200);
    row = await barRow(frame); assert.deepEqual(row.names, ['grip'], 'the grip tucks the panel into one dot');
    assert.deepEqual(row.small, []); assert.deepEqual(row.out, []);
    await frame.locator('.panf-more').count().then((n) => assert.ok(n === 1));
    await frame.locator('.panf-grip').click(); await p.waitForTimeout(200);
    assert.equal((await barRow(frame)).names.length, full, 'a tap on the dot opens the panel again');
    await frame.locator('.panf-more').click();
    assert.equal(await frame.locator('.panf-menu [data-panf=mini]').count(), 0, '⋯ has no separate minimise row any more');
    assert.equal(await frame.evaluate(() => [...document.querySelectorAll('.pan-pages')].filter((e) => !e.closest('.panf') && e.getClientRects().length).length), 0, 'ONE panel: no separate page bar');
    assert.equal(await frame.locator('.panf-menu [data-panf=add]').count(), 1, 'add is in ⋯ on every width');
    // ‹ › are ⋯ rows on touch (the phone here) and panel buttons with a mouse (desktop here), never both (owner 2026-12-17).
    for (const k of ['prev', 'next']) assert.equal(await frame.locator(`.panf-menu [data-panf=${k}]`).count(), viewport.width < 600 ? 1 : 0, `${k}: a ⋯ row on touch only`);
    if (viewport.width < 600) for (const k of ['select', 'redo', 'scroll', 'prev', 'next', 'add', 'delpage']) assert.equal(await frame.locator(`.panf-menu [data-panf=${k}]`).count(), 1, `390: ${k} is in ⋯`);
    await ctx.close();
  });
}

test('a drag stays inside the viewport and is remembered on this device', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1000 } }); let p = await ctx.newPage();
  let frame = await openJournal(p); await noTips(frame);
  const box = await frame.locator('.panf-mode').boundingBox();
  await p.mouse.move(box.x + 22, box.y + 22); await p.mouse.down();
  for (const [dx, dy] of [[-40, -40], [-300, -400], [-2000, -2000]]) await p.mouse.move(box.x + 22 + dx, box.y + 22 + dy, { steps: 4 });
  await p.mouse.up();
  const r = await frame.evaluate(() => { const b = document.querySelector('.panf').getBoundingClientRect(); return { l: b.left, t: b.top, mode: document.querySelector('.panf').dataset.mode }; });
  assert.ok(r.l >= 0 && r.t >= 0 && r.l <= 12 && r.t <= 12, `dragged past the corner, it stops inside the viewport (${JSON.stringify(r)})`);
  assert.equal(r.mode, 'draw', 'a drag of the mode button is not a tap');
  await waitFor(async () => /^\d+,\d+,0,0$/.test(String(await p.evaluate(() => localStorage.getItem('pa_floatbar')))), 'the shell stored the spot');
  await p.close(); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.waitForFunction(() => { const b = document.querySelector('.panf').getBoundingClientRect(); return b.left <= 12 && b.top <= 12; }, null, { timeout: 5000 });
  await ctx.close();
});

test('pen popover = colour + size; ⚙ holds the switches (no Disable swipe); the tip', { skip, timeout: 120000 }, async () => {
  let ctx = await newContext(); let p = await ctx.newPage(); let frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== 'note-float-bar') }));   // the one under test may show
  await ctx.close(); ctx = await newContext(); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.waitForFunction(() => window.PATips.current() === 'note-float-bar', null, { timeout: 8000 });
  const tip = await frame.evaluate(() => { const t = document.querySelector('.pat-tip'), x = t.querySelector('.pat-x').getBoundingClientRect(), b = document.querySelector('.panf').getBoundingClientRect(), r = t.getBoundingClientRect();
    return { text: t.textContent, x: [x.width, x.height], gap: Math.max(r.top - b.bottom, b.top - r.bottom, r.left - b.right, b.left - r.right) }; });
  assert.match(tip.text, /^工具栏/, 'the tip is 中文 first');
  assert.ok(tip.x[0] >= 44 && tip.x[1] >= 44, 'its ✕ is a 44 px tap');
  assert.ok(tip.gap <= 16, `beside the toolbar (gap ${tip.gap})`);
  await frame.locator('.pat-x').click();

  await frame.locator('.panf .pan-tool[data-tool=pen]').click();   // the Pen button (owner 2026-12-08) picks the pen
  assert.equal(await frame.evaluate(() => document.querySelector('.panf .pan-tool.on').dataset.tool), 'pen', 'the Pen button is lit');
  await frame.locator('.panf .pan-inkbtn').click();
  await frame.waitForFunction(() => document.querySelector('.pan-inkpop').classList.contains('on'));
  const vis = await frame.evaluate(() => [...document.querySelectorAll('.pan-inkpop .pan-fingerrow, .pan-inkpop .pan-inkrow, .pan-inkpop .pan-sendlog')].filter((e) => e.getClientRects().length).length);
  assert.equal(vis, 0, 'the pen popover has no switches and no log');
  assert.ok(await frame.evaluate(() => !!document.querySelector('.pan-inkpop .pan-sizerange').getClientRects().length), 'and has the size');
  await p.keyboard.press('Escape');

  await menuPick(frame, 'top'); await frame.locator('.pag-gear').click();
  const rows = await frame.evaluate(() => [...document.querySelectorAll('.pag-ov.on .pag-dev input')].map((c) => c.className.replace('pag-dev-', '')));
  assert.deepEqual(rows, ['yearBook', 'noteScroll', 'pageTurn', 'spread', 'fingerDraw', 'printInk', 'autoHideBar'], '⚙: the set-once switches, in order');
  assert.equal(await frame.evaluate(() => document.querySelectorAll('.pan-noflipcb, .pag-dev-noFlip').length), 0, 'the Disable swipe switch is gone');
  await frame.locator('.pag-dev-yearBook').click();
  await waitFor(async () => (await p.evaluate(() => localStorage.getItem('pa_yearbook'))) === '1', 'the shell stored Continuous book');
  await ctx.close();
});

test('tablet ink shortcuts use the current tool and shared width control', {skip}, async()=>{
  const ctx=await newContext({viewport:{width:1180,height:820},hasTouch:true,locale:'en-US'});
  try{
    const p=await ctx.newPage();
    p.setDefaultTimeout(6000);
    const f=await openJournal(p);
    await f.evaluate(()=>window.PATips?.dismiss());
    const tap=sel=>f.locator('.panf '+sel).tap();
    await tap('[data-ink="#2f6fed"]');
    const color=()=>f.locator('.panf .pan-inkdot').evaluate(el=>el.style.backgroundColor);
    assert.equal(await color(),'rgb(47, 111, 237)');
    await tap('[data-tool=highlighter]');
    await tap('[data-ink="#c1121f"]');
    assert.equal(await color(),'rgb(193, 18, 31)');
    await tap('[data-tool=pen]');
    assert.equal(await color(),'rgb(47, 111, 237)');
    await tap('.pan-width');
    await f.locator('.pan:has(.panf) .pan-inkpop.on .pan-sizerange').waitFor();
    await tap('.pan-inkbtn');
    await f.locator('.pan:has(.panf) .pan-inkpop.on').waitFor({state:'hidden'});
    for(const mode of ['draw','text']){
      if(mode==='text')await tap('.panf-mode');
      await f.locator('.panf[data-mode='+mode+']').waitFor();
      const row=await barRow(f);
      assert.deepEqual(row.out,[]);assert.deepEqual(row.small,[]);
      if(process.env.J_SHOT)await f.locator('.panf').screenshot({path:path.join(process.env.J_SHOT,'panote-'+mode+'-'+process.env.PA_E2E_ENGINE+'.png')});
    }
  }finally{await ctx.close();}
});
