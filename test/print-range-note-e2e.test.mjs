// 这篇笔记 · Print the note on screen (owner report 2026-12-09, iPad v5.57.1): an OLDER note open (created 11-29,
// written on again today), ⋯ → Print opened on "today" with nothing created today and said "No pages in this date range".
// Pins, in a REAL browser on a throwaway root (helpers-note-link, never the live node), the shipped Journal and SYNTHETIC
// notes, in America/Los_Angeles: the sheet opens on This note with From/To = that note's day and Print prints its pages;
// Today holds the note written on today; a range with nothing disables Print. PA_E2E_ENGINE=webkit: iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

process.env.TZ = 'America/Los_Angeles';   // node's dates and the page's must name the same local day
const TZ = 'America/Los_Angeles';
const DAY = 86400000;
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Reproduce the first minute of a local day, when "one minute ago" is still yesterday.
const midnight = new Date(2026, 11, 23).getTime();
const now = midnight + 48000;
const ink = (id) => ({ id, strokes: [{ c: '#0000d0', w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] }], pageHtml: '', images: [] });
const OLD = { id: 'nov29', created: midnight - 10 * DAY + 9 * 3600000, updated: midnight, pages: [ink('a'), ink('b')] };
// Another note of the SAME day: This note must not print it (GPT review v5574: the pick was the whole day).
const SIB = { id: 'nov29b', created: OLD.created + 3600000, updated: OLD.created + 3600000, pages: [ink('c')] };
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `entry-${OLD.id}.json`), JSON.stringify({ v: 2, id: OLD.id, template: 'plain', pages: OLD.pages }));
  fs.writeFileSync(path.join(d, `entry-${SIB.id}.json`), JSON.stringify({ v: 2, id: SIB.id, template: 'plain', pages: SIB.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: OLD.id, title: '', created: OLD.created, updated: OLD.updated },
    { id: SIB.id, title: '', created: SIB.created, updated: SIB.updated }] }));
});
after(teardown);

const noTips = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
async function openSheet(frame) {
  await frame.locator('.panf-more').click();
  // PANote positions this menu again on the next frame in WebKit. Wait for
  // that layout before aiming the click, including after a font has loaded.
  const print = frame.locator('.panf-menu.on [data-panf=print]');
  await print.evaluate(async el => {
    await el.ownerDocument.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await print.click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
}
const state = (frame) => frame.evaluate(() => ({ from: document.querySelector('.paprr-from').value, to: document.querySelector('.paprr-to').value,
  msg: document.querySelector('.paprr-msg').textContent, off: document.querySelector('.paprr-go').disabled }));

test('an older note open: Print opens on This note, its day, and prints its pages', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 }, timezoneId: TZ }); const p = await ctx.newPage();
  await p.clock.setFixedTime(now);
  const frame = await openJournal(p); await noTips(frame);
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await openSheet(frame);
  const s = await state(frame);
  assert.deepEqual(s, { from: ymd(OLD.created), to: ymd(OLD.created), msg: '', off: false }, 'the open note\'s day, Print offered');
  assert.notEqual(s.from, ymd(now), 'control: that day is not today');
  await frame.locator('.paprr [data-q=today]').click();
  assert.equal((await state(frame)).off, false, 'Today holds the note written on today');
  await frame.locator('.paprr [data-q=note]').click();   // prints at once (v5.58.2 NOTE_TAP_PRINTS): no Print press
  await p.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await p.evaluate(() => window.__printed === 0)) await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => document.querySelectorAll('#printRoot img').length), 2, 'both pages of THIS note, not the other note of its day');
  // Control: the same day as a typed date range prints both notes of that day (3 pages).
  await p.evaluate(() => { window.__printed = 0; });
  await openSheet(frame);
  await frame.locator('.paprr-from').fill(ymd(OLD.created)); await frame.locator('.paprr-to').fill(ymd(OLD.created));
  await frame.locator('.paprr-go').click();
  await p.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await p.evaluate(() => window.__printed === 0)) await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
  assert.equal(await p.evaluate(() => document.querySelectorAll('#printRoot img').length), 3, 'the date range holds both notes of that day');
  await ctx.close();
});

test('a range with no notes disables Print and says why', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, timezoneId: TZ }); const p = await ctx.newPage();
  await p.clock.setFixedTime(now);
  const frame = await openJournal(p); await noTips(frame);
  await openSheet(frame);
  await frame.locator('.paprr-from').fill('2001-01-01'); await frame.locator('.paprr-to').fill('2001-01-02');
  const s = await state(frame);
  assert.equal(s.off, true, 'Print is disabled'); assert.match(s.msg, /^这段日期里没有页面/);
  const fit = await frame.evaluate(() => [...document.querySelectorAll('.paprr-quick button')].map((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth));
  assert.ok(fit.every(Boolean), `390 px: four quick picks fit (${fit})`);
  await ctx.close();
});

test('[webkit-ci] Export PDF saves the open entry or selected dates only after approval', {skip,timeout:90000},async()=>{
  const ctx=await newContext({viewport:{width:1024,height:1366},hasTouch:true,timezoneId:TZ,acceptDownloads:true});
  try {
    const p=await ctx.newPage();
    await p.clock.setFixedTime(now);
    const frame=await openJournal(p); await noTips(frame);
    let downloads=0;
    p.on('download',()=>downloads++);
    await p.evaluate(()=>{window.__prints=0;window.print=()=>window.__prints++;});
    await openSheet(frame);
    const exportButton=frame.locator('.paprr-pdf');
    await exportButton.tap();
    await p.locator('#acCancel').tap();
    await frame.waitForFunction(()=>!document.querySelector('.paprr-pdf').disabled);
    assert.equal(downloads,0);
    for(const pages of [2,3]){
      if(pages===3){
        await openSheet(frame);
        await frame.locator('.paprr-from').fill(ymd(OLD.created));
        await frame.locator('.paprr-to').fill(ymd(OLD.created));
      }
      await exportButton.tap();
      await p.locator('#acOk').waitFor();
      assert.equal(downloads,pages-2);
      const file=p.waitForEvent('download',{timeout:10000});
      await p.locator('#acOk').tap();
      const download=await file;
      assert.equal(download.suggestedFilename(),ymd(OLD.created)+'.pdf');
      const bytes=fs.readFileSync(await download.path()).toString('latin1');
      assert.ok(bytes.startsWith('%PDF-1.4'));
      assert.ok(bytes.includes('/Count '+pages+' '));
      assert.equal(bytes.match(/\/Subtype \/Image/g).length,pages);
      await frame.locator('.paprr').waitFor({state:'hidden'});
    }
    assert.equal(await p.evaluate(()=>window.__prints),0);
  } finally {await ctx.close();}
});

test('[webkit-ci] Cancel during PDF encoding retires the pending Save prompt', {skip,timeout:45000},async()=>{
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true,timezoneId:TZ});
  try{
    const page=await ctx.newPage(), frame=await openJournal(page);
    await noTips(frame);
    await openSheet(frame);
    await page.evaluate(()=>{
      const original=HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob=function(...args){
        HTMLCanvasElement.prototype.toBlob=original;
        window.resumePdf=()=>original.apply(this,args);
      };
      window.confirmations=0;
      const show=HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal=function(){ if(this.id==='actConfirm') window.confirmations++; return show.call(this); };
    });
    await frame.locator('.paprr-pdf').tap();
    await page.waitForFunction(()=>!!window.resumePdf);
    await frame.locator('.paprr-cancel').tap();
    await page.waitForFunction(()=>!appFrameOf(document.querySelector('#fr').contentWindow).pdfJob);
    await page.evaluate(()=>window.resumePdf());
    await frame.waitForFunction(()=>!document.querySelector('.paprr').open);
    await openSheet(frame);
    await frame.locator('.paprr-pdf').tap();
    await page.locator('#acOk').waitFor();
    await page.locator('#acCancel').tap();
    assert.equal(await page.evaluate(()=>window.confirmations),1,'only the replacement job asks');
  }finally{await ctx.close();}
});
