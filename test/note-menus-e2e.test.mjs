// Journal menus, sorted (owner iPad 2026-12-09: "settings are scattered and confusing"). WebKit, iPad 834 and phone 390:
// ⋯ carries Templates and Bookmarks, rarely used rows (Transcript) sit last under a divider; ⚙ Settings carries the Page
// turn and Two pages switches; the prompts and the JSON box sit under Advanced, closed until opened.
// PA_SHOTS=<dir> saves menus-<size>-*.png for a look.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);
const SHOT = process.env.PA_SHOTS || '';
const noTips = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
// Every visible tap target inside sel: under 44 px, outside the viewport, or with text cut off.
// checkVisibility, not getClientRects: WebKit hides a closed <details> body with content-visibility, which keeps boxes.
const audit = (f, sel) => f.evaluate((s) => { const out = { small: [], off: [], cut: [] };
  for (const b of document.querySelectorAll(s + ' button,' + s + ' summary,' + s + ' label')) { if (!b.getClientRects().length || !b.checkVisibility()) continue;
    const r = b.getBoundingClientRect(), n = (b.textContent || b.className).trim().slice(0, 30);
    if (r.height < 44 && !b.closest('.pag-ft')) out.small.push(n + ' ' + Math.round(r.height));
    if (r.left < 0 || r.right > innerWidth + 0.5) out.off.push(n);
    if (b.scrollWidth > b.clientWidth + 1) out.cut.push(n); }
  out.sideways = document.documentElement.scrollWidth > innerWidth; return out; }, sel);

for (const [name, viewport] of [['ipad', { width: 834, height: 1194 }], ['phone', { width: 390, height: 844 }]]) {
  test(`WebKit ${name}: ⋯ Templates + Bookmarks, Transcript last; ⚙ Page turn + Two pages; Advanced closed, opens`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext({ viewport, hasTouch: true }); const p = await ctx.newPage();
    try {
      const frame = await openJournal(p); await noTips(frame);
      await frame.locator('.panf-more').click();
      const rows = await frame.evaluate(() => [...document.querySelectorAll('.panf-menu > *')].map((e) => e.dataset.panf || (e.classList.contains('panf-sep') ? '|' : '?')));
      const labels = await frame.evaluate(() => [...document.querySelectorAll('.panf-menu button')].map((b) => b.textContent.trim()));
      assert.ok(labels.some((l) => /^模板/.test(l)), `a Templates row ${JSON.stringify(labels)}`);
      assert.ok(labels.some((l) => /^书签/.test(l)), 'a Bookmarks row');
      assert.ok(!labels.some((l) => /页面设置|Page settings/.test(l)), 'no Page settings row');
      const sep = rows.indexOf('|');
      assert.ok(sep > rows.indexOf('settings') && sep < rows.indexOf('transcript'), `Transcript sits last, under the divider ${JSON.stringify(rows)}`);
      assert.deepEqual(await audit(frame, '.panf-menu'), { small: [], off: [], cut: [], sideways: false }, 'the ⋯ menu fits');
      if (SHOT) await p.screenshot({ path: path.join(SHOT, `menus-${name}-more.png`) });

      await frame.locator('.panf-menu [data-panf=paper]').click(); await p.waitForTimeout(300);
      const tpl = await frame.evaluate(() => { const pop = document.querySelector('.pan-paperpop');
        return { on: pop.classList.contains('on'), txt: [...pop.children].filter((e) => e.getClientRects().length).map((e) => e.textContent.trim().slice(0, 12)) }; });
      assert.ok(tpl.on, 'Templates opens');
      assert.ok(!tpl.txt.some((t) => /翻页|书签|双页/.test(t)), `Templates holds only Template and Background ${JSON.stringify(tpl.txt)}`);
      if (SHOT) await p.screenshot({ path: path.join(SHOT, `menus-${name}-templates.png`) });
      await p.keyboard.press('Escape');

      await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=bookmarks]').click(); await p.waitForTimeout(300);
      assert.ok(await frame.evaluate(() => document.querySelector('.pnb-bmpop').classList.contains('on')), 'Bookmarks opens its sheet');
      const bm = await frame.evaluate(() => ({ t: document.querySelector('.pnb-bmpop').textContent, n: document.querySelectorAll('.pnb-bmpop .pnb-bm').length }));
      assert.ok(bm.n > 0 || /还没有书签|No bookmarks yet/.test(bm.t), `rows or the empty-state line ${JSON.stringify(bm)}`);
      assert.deepEqual(await audit(frame, '.pnb-bmpop'), { small: [], off: [], cut: [], sideways: false }, 'the Bookmarks sheet fits');
      if (SHOT) await p.screenshot({ path: path.join(SHOT, `menus-${name}-bookmarks.png`) });
      await frame.locator('.pnb-bmpop .pnb-x').click();

      await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=settings]').click(); await p.waitForTimeout(400);
      const dev = await frame.evaluate(() => [...document.querySelectorAll('.pag-ov.on .pag-dev input')].map((c) => c.className.replace('pag-dev-', '')));
      for (const k of ['yearBook', 'noteScroll', 'pageTurn', 'spread', 'fingerDraw', 'printInk', 'autoHideBar']) assert.ok(dev.includes(k), `⚙ has ${k} ${JSON.stringify(dev)}`);
      const lbl = await frame.evaluate(() => [...document.querySelectorAll('.pag-ov.on .pag-dev')].map((l) => l.textContent.trim()));
      assert.ok(lbl.some((l) => /翻页|Page turn/.test(l)) && lbl.some((l) => /横屏双页|Two pages/.test(l)), JSON.stringify(lbl));
      const adv = await frame.evaluate(() => { const d = document.querySelector('.pag-ov.on .pag-adv');
       
        return { open: d.open, sum: d.querySelector('summary').textContent, prefsShown: document.querySelector('.pag-ov.on .pag-mono').checkVisibility({ contentVisibilityAuto: true }),
          tips: !!(document.querySelector('.pag-ov.on .pag-tipsreset') || { getClientRects: () => [] }).getClientRects().length }; });
      assert.equal(adv.open, false, 'Advanced is closed by default'); assert.match(adv.sum, /^高级/);
      assert.equal(adv.prefsShown, false, 'the JSON box is hidden inside it'); assert.ok(adv.tips, 'Show tips again stays visible');
      assert.deepEqual(await audit(frame, '.pag-ov.on .pag-bd'), { small: [], off: [], cut: [], sideways: false }, 'the Settings sheet fits');
      if (SHOT) await p.screenshot({ path: path.join(SHOT, `menus-${name}-settings.png`) });
      await frame.locator('.pag-ov.on .pag-adv summary').click(); await p.waitForTimeout(200);
      assert.ok(await frame.evaluate(() => document.querySelector('.pag-ov.on .pag-adv').open && document.querySelector('.pag-ov.on .pag-mono').checkVisibility()), 'Advanced opens and shows the JSON box');
      await p.waitForFunction(() => localStorage.getItem('pa_settingsadv') === '1', null, { timeout: 5000 });   // the shell keeps it for this device
      if (SHOT) await p.screenshot({ path: path.join(SHOT, `menus-${name}-advanced.png`) });
      await frame.locator('.pag-ov.on .pag-adv summary').click();   // closed again: the next run (and the owner's device) starts at the default
      await p.waitForFunction(() => localStorage.getItem('pa_settingsadv') === '0', null, { timeout: 5000 });
    } finally { await ctx.close(); }
  });
}

test('[webkit-ci] Journal settings and filled actions stay readable in both color schemes', { skip, timeout:60000 }, async () => {
  const ctx = await newContext({viewport:{width:1194,height:834},hasTouch:true,isMobile:true});
  try {
    const p = await ctx.newPage(), f = await openJournal(p);
    await noTips(f);
    await f.locator('.panf-more').click();
    await f.locator('.panf-menu [data-panf=settings]').click();
    const save = f.locator('.pag-ov.on .pag-go');
    await save.waitFor();
    for (const colorScheme of ['dark','light']) {
      await p.emulateMedia({colorScheme});
      const checks = await f.evaluate(() => {
        const lum = rgb => rgb.match(/\d+/g).slice(0,3).reduce((sum,n,i)=>{
          const v=n/255;
          return sum+[0.2126,0.7152,0.0722][i]*(v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
        },0);
        const css = selector => getComputedStyle(document.querySelector(selector));
        const ratios = ['.pag-go','.pac-lbulksum','.pan-linkok','.pac-go'].map(selector=>{
          const style=css(selector), text=lum(style.color), fill=lum(style.backgroundColor);
          return [selector,(Math.max(text,fill)+0.05)/(Math.min(text,fill)+0.05)];
        });
        return {ratios,fill:css('.pag-go').backgroundColor,check:css('.pag-dev input').accentColor};
      });
      for (const [selector,ratio] of checks.ratios) assert.ok(ratio>=4.5, colorScheme+' '+selector+' '+ratio);
      assert.equal(checks.check,checks.fill);
    }
    await save.click();
    await save.waitFor({state:'hidden'});
  } finally { await ctx.close(); }
});
