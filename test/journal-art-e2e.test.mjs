// [webkit-ci] The model CLI is simulated. Use the shipped Format panel, real template
// job, library and Journal store. The finished design must never edit a page by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { saveJournal } from '../lib/assistant-journal.mjs';
import { skip, setup, teardown, notesDir, newContext, openJournal, showTopBar, port } from './helpers-note-link.mjs';
import { api, waitFor } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { svg } from './helpers-stationery.mjs';

test('Journal artwork survives leaving, stays separate until applied, and renders on the reopened entry', { skip, timeout:60000 }, async t=>{
  const bin=fs.mkdtempSync(path.join(os.tmpdir(),'pa-art-'));
  t.after(async()=>{ await teardown(); rmTemp(bin); });
  const release=path.join(bin,'ready');
  const cli=writeFakeCli(bin,'claude',`#!/usr/bin/env node
import fs from 'node:fs';
import crypto from 'node:crypto';
const id=crypto.randomUUID(),start=Date.now();
console.log(JSON.stringify({type:'system',subtype:'init',session_id:id}));
let prompt='';
process.stdin.on('data',d=>{prompt+=d;});
const timer=setInterval(()=>{
  if(!fs.existsSync(${JSON.stringify(release)})&&Date.now()-start<30000) return;
  clearInterval(timer);
  const result=prompt.includes('Second design')?'<svg><script>bad()</script></svg>':${JSON.stringify(svg('<circle cx="40" cy="40" r="24" fill="#ab3456"/>'))};
  console.log(JSON.stringify({type:'result',subtype:'success',result,session_id:id}));
},100);`);
  await setup({from:'workspace/apps/notes',extraConfig:{claude_cmd:cli}});
  const user={workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'};
  assert.ok(saveJournal(user,{text:'Annual review\nPrivate milestone 6498'}).ok);
  const ctx=await newContext({viewport:{width:820,height:1100},hasTouch:true,isMobile:true});
  const jobs=async()=>(await (await api(port,'/api/app-convos?templates=1&app=notes')).json()).convos;
  async function artwork(p){
    p.setDefaultTimeout(10000);
    const f=await openJournal(p,{touch:true});
    await f.evaluate(()=>PATips.dismiss());
    await f.locator('.pan-textlayer').filter({hasText:'6498'}).first().waitFor();
    await showTopBar(f);
    await f.locator('.pan-format').click();
    await f.locator('[data-format-ai]').click();
    return f;
  }
  const p=await ctx.newPage(), f=await artwork(p);
  const initial=await f.locator('.pnfa-brief').inputValue();
  assert.ok(initial.length&&!initial.includes('6498'));
  await f.locator('[data-format-styles]').click();
  await f.locator('[data-preset="review-ink"]').click();
  await f.locator('[data-format-ai]').click();
  assert.notEqual(await f.locator('.pnfa-brief').inputValue(),initial);
  await f.locator('.pnfa-brief').fill('Ruby sun in the upper left');
  const [request]=await Promise.all([p.waitForRequest('**/api/chat'),f.locator('.pnfa-generate').click()]);
  const body=request.postDataJSON();
  assert.match(body.message,/Ruby sun/);
  assert.doesNotMatch(JSON.stringify(body),/Private milestone/);
  assert.ok(body.templateJob.id);
  await waitFor(async()=>(await jobs())[0]?.state==='running','design accepted');
  await p.close();
  assert.equal((await jobs())[0]?.state,'running');
  fs.writeFileSync(release,'yes');
  await waitFor(async()=>(await jobs())[0]?.state==='ready','finished with no browser',{timeoutMs:15000});
  const next=await ctx.newPage(), back=await artwork(next);
  const design=back.locator('[data-art-id="ai-'+body.templateJob.id+'"]');
  await design.locator('canvas').waitFor();
  await waitFor(async()=>!(await jobs()).length,'saved to the template library');
  // Sample the rendered sun, not just a selected button or an id in storage.
  function sun(){
    const canvas=document.querySelector('canvas.pan-bg');
    const at=Math.round(canvas.width*40/816);
    const [r,g,b]=canvas.getContext('2d').getImageData(at,at,1,1).data;
    return r>g+25&&b>g+8;
  }
  assert.equal(await back.evaluate(sun),false);
  // A rejected model answer leaves the usable design intact and doesn't affect the note.
  await back.locator('.pnfa-brief').fill('Second design');
  await back.locator('.pnfa-generate').click();
  await back.locator('.pnfa-status.err').waitFor();
  await waitFor(async()=>!(await jobs()).length,'rejected answer cleared');
  assert.equal(await back.locator('[data-art-id]').count(),1);
  await design.click();
  await back.waitForFunction(()=>!document.querySelector('[data-format-apply]').disabled||document.querySelector('.pnf main > [role=status]').textContent);
  assert.equal(await back.locator('.pnf main > [role=status]').textContent(),'');
  await back.locator('[data-format-apply]').click();
  await back.waitForFunction(sun);
  await back.evaluate(()=>flushAll());
  await next.evaluate(()=>PALocalSave.syncNow());
  const reopened=await openJournal(next,{touch:true});
  await reopened.waitForFunction(sun);
  assert.match(await reopened.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),/Private milestone 6498/);
  await ctx.close();
});
