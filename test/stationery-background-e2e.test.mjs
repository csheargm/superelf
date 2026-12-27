// [webkit-ci] Close the whole browser page while the model is still working.
// Only the model CLI is replaced. The app, server, account and file store are real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { skip, setup, teardown, newContext, openJournal, showTopBar, port } from './helpers-note-link.mjs';
import { api, waitFor } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { svg } from './helpers-stationery.mjs';

test('Journal saves a server design after closing the tab, then tweaks a copy without applying either', { skip, timeout: 60000 }, async t => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-design-'));
  t.after(async () => { await teardown(); rmTemp(bin); });
  const release = path.join(bin, 'ready');
  const cli = writeFakeCli(bin, 'claude', `#!/usr/bin/env node
import fs from 'node:fs';
import crypto from 'node:crypto';
let prompt = '';
process.stdin.on('data', d => prompt += d).on('end', () => {
  const id = crypto.randomUUID();
  console.log(JSON.stringify({type:'system',subtype:'init',session_id:id}));
  const start = Date.now();
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(release)}) && Date.now()-start < 20000) return;
    clearInterval(timer);
    const color = prompt.includes('Make it blue') && prompt.includes('ab3456') ? '#123456' : '#ab3456';
    const text = ${JSON.stringify(svg('<circle cx="40" cy="40" r="12" fill="COLOR"/>'))}.replace('COLOR',color);
    console.log(JSON.stringify({type:'result',subtype:'success',result:text,session_id:id}));
  },100);
});`);
  await setup({from:'workspace/apps/notes', extraConfig:{claude_cmd:cli}});
  const ctx = await newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  async function templates(page) {
    page.setDefaultTimeout(10000);
    const f = await openJournal(page);
    await f.evaluate(() => PATips.dismiss());
    await showTopBar(f);
    await f.locator('.pan-hmore, .pan-paperbtn').first().click();
    if (await f.locator('.pan-ovf.on').count()) await f.locator('.pan-ovf [data-ovf=paper]').click();
    return f;
  }
  const page = await ctx.newPage(), f = await templates(page);
  await f.locator('.pst-tools button').first().click();
  await f.locator('.pst-ai textarea').fill('Winter lights');
  const jobs = async () => (await (await api(port,'/api/app-convos?templates=1&app=notes')).json()).convos;
  const [request] = await Promise.all([page.waitForRequest('**/api/chat'), f.locator('.pst-ai button').click()]);
  assert.ok(request.postDataJSON().templateJob?.id);
  await waitFor(async () => (await jobs())[0]?.state === 'running', 'server accepted design');
  await page.close();
  const [pending] = await jobs();
  assert.equal(pending.state, 'running', 'the browser closed before the model answered');
  const other = await api(port,'/api/app-convos?templates=1&app=bible');
  assert.deepEqual((await other.json()).convos, []);
  fs.writeFileSync(release,'yes');
  await waitFor(async () => (await jobs())[0]?.state === 'ready', 'design finished without a browser', {timeoutMs:15000});
  const wrong = await api(port,'/api/template-jobs',{method:'POST',body:JSON.stringify({...pending,app:'bible'})});
  assert.equal((await wrong.json()).ok,false);
  const late = await api(port,'/api/template-jobs',{method:'POST',body:JSON.stringify({...pending,app:'notes',cancel:true})});
  assert.equal((await late.json()).stopped,false);
  assert.equal((await jobs())[0].state,'ready');
  const returned = await ctx.newPage(), back = await templates(returned);
  const mine = back.locator('.pst-th[data-src=mine]');
  await mine.first().waitFor();
  assert.equal(await mine.count(), 1);
  await back.locator('.pst-edit').first().click();
  await back.locator('.pst-draft .pst-row input').last().fill('Make it blue');
  await back.locator('.pst-draft .pst-row button').last().click();
  await mine.nth(1).waitFor();
  assert.equal(await back.locator('.pst-th[data-src=mine].on').count(), 0);
  await waitFor(async () => !(await jobs()).length, 'both designs acknowledged');
  const again = await templates(returned);
  await again.locator('.pst-th[data-src=mine]').nth(1).waitFor();
  const designs = await again.evaluate(() => PAStationery.list().filter(t => t.source === 'mine').map(t => t.svg));
  assert.equal(designs.length, 2);
  assert.match(designs[0], /ab3456/);
  assert.match(designs[1], /123456/);
  // A second visit while a new job is running refreshes by itself.
  fs.unlinkSync(release);
  const start = async (frame, desc) => {
    await frame.locator('.pst-tools button').first().click();
    await frame.locator('.pst-ai textarea').fill(desc);
    await frame.locator('.pst-ai button').click();
    await waitFor(async () => (await jobs())[0]?.state === 'running', 'another design accepted');
  };
  await start(again, 'Summer');
  await returned.close();
  const third = await templates(await ctx.newPage());
  await third.locator('.pst-msg').filter({hasText:/设计中|Designing in the background/}).first().waitFor();
  fs.writeFileSync(release,'yes');
  await third.locator('.pst-th[data-src=mine]').nth(2).waitFor();
  await waitFor(async () => !(await jobs()).length, 'background job was saved');
  fs.unlinkSync(release);
  await start(third, 'Cancel me');
  await third.locator('.pst-draft button').filter({hasText:/取消|Cancel/}).click();
  await waitFor(async () => !(await jobs()).length, 'explicit cancel stopped the server job');
  assert.equal(await third.locator('.pst-th[data-src=mine]').count(), 3);
  await ctx.close();
});
