// Journal uses the real PANote ink layer and PAChat composer. The pen is a replay, not a device test.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup, teardown, newContext, openJournal, notesDir, showTopBar, textMode, skip } from './helpers-note-link.mjs';
import { installPen, journalSettled, journalStored } from './helpers-pen-replay.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const title = 'Making time to draw', words = 'I found my little sketchbook again.';
const file = name => notesDir() + '/' + name + '.json';
before(async () => {
  if (skip) return;
  await setup({ from: 'workspace/apps/notes' });
  const created = Date.now();
  fs.mkdirSync(notesDir(), { recursive: true });
  fs.writeFileSync(file('journal'), JSON.stringify({ v: 1, entries: [{ id: 'one', title, created, updated: created }] }));
  const page = { id: 'p1', pageHtml: '<div>' + words + '</div>', strokes: [], images: [] };
  fs.writeFileSync(file('entry-one'), JSON.stringify({ v: 2, id: 'entry1', template: 'ruled', pages: [page] }));
});
after(teardown);

async function write(frame) {
  await installPen(frame);
  const count = journalStored().length;
  await frame.evaluate(async () => {
    const r = document.querySelector('.pan-ink').getBoundingClientRect();
    const x = r.left + 115, y = r.top + 330;
    await __pen.stroke({ pts: [[x,y], [x+20,y+6], [x+40,y+14]], id: 44, dt: 12 }, (a,b) => [a,b]);
  });
  assert.equal((await journalSettled(frame)).length, count + 1);
  assert.ok(readNoteJson(file('entry-one')).pages[0].pageHtml.includes(words));
}

async function isolateQuotes(frame, input, helper) {
  const quote = helper.locator('button').first();
  await quote.click();
  const draft = await input.inputValue();
  assert.equal(draft, 'A thought\n\n“' + words + '”');
  await input.fill(draft.slice(0, -1)); // edit the quote, removing its closing mark
  const next = await input.evaluate(el => {
    el.closest('.pj-chat').querySelector('.pac-newC').click();
    return el.value; // read synchronously, before any mutation observer
  });
  assert.equal(next, 'A thought', 'new chat keeps just the question');
  await quote.click();
  const loading = await input.evaluate(el => {
    askChat.open('note:other');
    return el.value;
  });
  assert.equal(loading, 'A thought', 'switch strips the quote before thread loading');
  await quote.click();
  const followup = draft + '\n\nWhy did I stop?';
  await input.fill(followup);
  await quote.click();
  assert.equal(await input.inputValue(), followup, 'repeating Quote preserves the follow-up without duplicating text');
  await frame.locator('.pj-chat .pac-newC:visible').click();
  assert.equal(await input.inputValue(), 'A thought', 'only the first prequote draft survives');
  await quote.click();
  await frame.locator('.pj-chat .pac-go:visible').click();
  await frame.locator('.pj-chat .pac-m.me:visible').first().waitFor();
  assert.equal(await input.inputValue(), '', 'sent question stays cleared');
  await frame.locator('.pj-chat .pac-acts.me [aria-label="Edit"]:visible').click();
  assert.ok((await input.inputValue()).includes(words), 'Edit restores the quoted message');
  await frame.locator('.pj-chat .pac-newC:visible').click();
  assert.equal(await input.inputValue(), '', 'editing a sent quote cannot carry it into another thread');
}

for (const width of [1180, 390]) {
  test('[webkit-ci] Journal ink and private Ask Elf draft at ' + width, { skip, timeout: 90000 }, async () => {
    const ctx = await newContext({ viewport: { width, height: 820 }, hasTouch: true, locale: 'en-US' });
    try {
      // Intercept the broker before the simulated Send can reach a model.
      await ctx.addInitScript(() => window.addEventListener('message', e => {
        const m = e.data;
        if (m?.kind === 'elf-memory') window.memoryPage = m.anchor;
        if (m?.pa !== 'req' || m.kind !== 'chat') return;
        e.stopImmediatePropagation();
        e.source.postMessage({ pa: 'res', id: m.id, done: true, ok: true }, '*');
      }, true));
      const frame = await openJournal(await ctx.newPage(), { touch: true });
      await frame.evaluate(() => PATips.dismiss());
      await write(frame);
      await showTopBar(frame);
      assert.ok(await frame.locator('.pan-htitle').getAttribute('data-day'));
      await frame.locator('.pan-hask').click();
      const helper = frame.locator('.pj-helper:visible'), input = frame.locator('.pj-chat .pac-inp:visible');
      await helper.waitFor();
      await frame.locator('.pj-chat .pac-memory:visible').click();
      const shell=frame.page();
      await shell.locator('#emClose').click();
      assert.deepEqual(await shell.evaluate(()=>window.memoryPage),{path:'entry-one.json',page:0,pageId:'p1'});
      const chat = await frame.locator('.pj-chat .pac:visible, .pj-chat.pac:visible').first().boundingBox();
      if (width === 390) assert.ok(chat.y > 120 && chat.height > 420, 'sheet leaves paper visible');
      else assert.ok(chat.x >= width / 2, 'rail leaves writing room');
      assert.equal(await input.inputValue(), '');
      await input.fill('A thought');
      await helper.locator('button').first().click();
      assert.equal(await input.inputValue(), 'A thought\n\n“' + words + '”');
      await helper.locator('button').nth(1).click();
      assert.ok((await input.inputValue()).includes('reflect'));
      assert.equal(await frame.locator('.pj-chat .pac-m.me').count(), 0);
      await frame.locator('.pj-chat .pac-newC:visible').click();
      assert.ok(!(await input.inputValue()).includes(words), 'new chat does not inherit quoted private text');
      assert.ok((await input.inputValue()).startsWith('A thought'));
      await input.fill('A thought');
      await isolateQuotes(frame, input, helper);
    } finally { await ctx.close(); }
  });
}

test('[webkit-ci] Ask Elf opened before first save stays with that Journal entry', { skip, timeout: 90000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1180, height: 820 } });
  try {
    await ctx.addInitScript(() => {
      window.turns = [];
      window.addEventListener('message', e => {
        const m = e.data;
        if (m?.pa !== 'req' || m.kind !== 'chat') return;
        e.stopImmediatePropagation();
        window.turns.push(m.convoId);
        e.source.postMessage({ pa: 'res', id: m.id, done: true, ok: true,
          ev: { type: 'convo', id: 'thread' + window.turns.length } }, '*');
      }, true);
    });
    const page = await ctx.newPage(), frame = await openJournal(page);
    await frame.evaluate(() => PATips.dismiss());
    for (const n of [1, 2]) {
      const key = await frame.evaluate(async () => {
        await newEntry();
        if (!document.querySelector('.pan-txted')) document.querySelector('.pan-mtext').click();
        await openAsk();
        return chatScope();
      });
      const editor = frame.locator('.pan-textlayer[contenteditable=true]:visible').first();
      await editor.fill('Private entry ' + n, {timeout: 4000});
      await frame.evaluate(() => pad.flush());
      const id = await frame.evaluate(() => curId);
      assert.ok(id);
      assert.equal(key, 'note:' + id);
      await frame.locator('.pj-helper:visible button').first().click();
      assert.equal(await frame.locator('.pj-chat .pac-inp:visible').inputValue(), '“Private entry ' + n + '”');
      await frame.locator('.pj-chat .pac-go:visible').click();
      await frame.waitForFunction(n => entryById(curId).chat === 'thread' + n, n, { timeout: 5000 });
    }
    assert.deepEqual(await page.evaluate(() => window.turns), [null, null]);
  } finally { await ctx.close(); }
});

// iOS reports keyboard overlap to the shell, not the iframe. Test the actual header tap,
// remembered panel positions and hit targets, not just whether the DOM says "visible".
for (const width of [1024, 810]) test('[webkit-ci] Journal header opens Ask Elf above paper and keyboard at '+width, {skip,timeout:45000}, async()=>{
  const height=1366, cover=460;
  const ctx=await newContext({viewport:{width,height},hasTouch:true,isMobile:true,locale:'en-US'});
  try {
    const page=await ctx.newPage(), frame=await openJournal(page,{touch:true});
    await frame.evaluate(()=>PATips.dismiss());
    await textMode(frame);
    await showTopBar(frame);
    const keyboard=async n=>{
      await page.evaluate(inset=>document.querySelector('#fr').contentWindow.postMessage({pa:'kb',inset},'*'),n);
      await frame.waitForFunction(inset=>PAKeyboard.cover()===inset,n);
    };
    await keyboard(cover);
    const wide=await frame.evaluate(()=>splitOn());
    if(wide) await frame.evaluate(()=>ensureRail().win('chat').float({x:180,y:560,w:450,h:650}));
    await frame.locator('.pan-hask').tap();
    const input=frame.locator('.pj-chat .pac-inp:visible');
    await input.waitFor();
    const hit=()=>input.evaluate(e=>{
      const r=e.getBoundingClientRect();
      return [document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e, r.top>=(e.closest('.paw-body')?.getBoundingClientRect().top||0) && r.bottom<=innerHeight-PAKeyboard.cover()];
    });
    assert.deepEqual(await hit(),[true,true],'tap reaches the composer above the keyboard');
    await input.fill('Keep this draft');
    if(wide) for(const mode of ['br','bottom','right','max']){
      await frame.evaluate(m=>{const w=rail.win('chat');if(m==='max')w.maximize();else w.dock(m);},mode);
      assert.deepEqual(await hit(),[true,true],mode);
    }
    if(wide){
      const sendVisible=await frame.evaluate(()=>{
        const note=PAWin.create({key:'note',title:'Note'});
        note.open();note.minimize();
        const go=document.querySelector('.pj-chat .pac-go'), r=go.getBoundingClientRect();
        const visible=go.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        note.destroy();
        return visible;
      });
      assert.ok(sendVisible,'a minimized sibling cannot intercept Send');
      await page.setViewportSize({width:1024,height:768});
      await page.evaluate(()=>{Object.defineProperty(visualViewport,'height',{configurable:true,value:308});});
      await keyboard(cover);
      await frame.evaluate(()=>{
        const w=rail.win('chat');w.restore();w.dock('bottom');
        const bar=document.querySelector('.paw-win.on .paw-bar');
        for(let i=0;i<6;i++) bar.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,shiftKey:true,bubbles:true}));
      });
      await input.fill('Keep this draft\nsecond line\nthird line\nfourth line');
      assert.deepEqual(await hit(),[true,true],'landscape bottom dock keeps a multiline draft reachable');
      await input.fill('Keep this draft');
      await page.evaluate(()=>{delete visualViewport.height;});
      await page.setViewportSize({width,height});
    }
    await keyboard(0);
    assert.ok((await input.boundingBox()).y>height-cover,'full height returns');
    assert.equal(await input.inputValue(),'Keep this draft');
  } finally {await ctx.close();}
});
