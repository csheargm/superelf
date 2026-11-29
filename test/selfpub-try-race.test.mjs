// Nightly review 2026-11-29, two races in the owner's Try it → Publish flow (docs/adr/0049 §5), driven in a real
// browser over the shipped web/selfpub-try.js + web/selfpub.js with the server answers held by hand:
//   1. a Try it request made after an Update (a new verified tree) never reuses the link still on its way for the
//      tree before it — the preview would show, and count as tried, the pre-update tree;
//   2. a Publish answer that comes back after the owner opened another change never writes into that change's
//      sheet, and never attaches a Try it / Update button there that acts for the first change;
//   3. (GPT review) the Try it request names its tree, and a late token prompt never replaces an app Publish's
//      result that re-filled the same sheet.
// PAPublish.sheet is a stand-in with the real one's reuse of ONE #pubSheet (web/publish.js): that reuse is the bug.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, chromium } from './helpers-note-link.mjs';

const read = (f) => fs.readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const STUBS = `
  window.ROLE='owner'; window._SEEN=new Set(); window.PATipsShell={tip(){}};
  window.esc=(s)=>String(s).replace(/[&<>"']/g,(c)=>'&#'+c.charCodeAt(0)+';');
  window.tokenShown=0; window.PAPublish={ tokenNeeded(){ window.tokenShown++; }, hitsHtml(){ return ''; },
    sheet(html,withGo){ let s=document.getElementById('pubSheet'); if(!s){ s=document.createElement('div'); s.id='pubSheet'; document.body.appendChild(s); }
      s.innerHTML=html+'<button data-pub="close" id="pubClose">x</button>'+(withGo?'<button data-pub="go" id="pubGo">go</button>':'');
      s.onclick=(e)=>{ const b=e.target.closest('[data-pub]'); if(b&&b.dataset.pub==='close') s.remove(); }; return s; } };
  // The server, by hand: each request waits in window.held until the test answers it.
  window.held=[]; window.answer=(i,body,status=200)=>window.held[i].resolve(new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}}));
  window.api=(u,o)=>{ if(/\\/shot\\//.test(u)) return Promise.resolve(new Response('',{status:404}));
    return new Promise((resolve)=>window.held.push({ u:String(u), body:o&&o.body, resolve })); };
`;
const preview = (id, extra) => ({ id, title: 't', ready: true, verify: { tests: { ci: true }, render: {} }, repo: 'example/repo', hash: 'h-' + id, hits: [], refused: [],
  files: [{ path: 'web/a.js', bytes: 1 }], deletes: [], diff: 'd', web: true, issues: [], stale: null, tree: 'tree1', ...extra });

let browser, page;
before(async () => {
  if (skip) return;
  browser = await chromium.launch(); page = await browser.newPage({ viewport: { width: 390, height: 844 } });
});
after(async () => { if (browser) await browser.close(); });
async function fresh() {
  await page.setContent('<!doctype html><body></body>');
  await page.addScriptTag({ content: STUBS }); await page.addScriptTag({ content: read('selfpub-try.js') }); await page.addScriptTag({ content: read('selfpub.js') });
}
const heldUrls = () => page.evaluate(() => window.held.map((h) => h.u));
async function waitHeld(n) { await page.waitForFunction((k) => window.held.length >= k, n, { timeout: 5000 }); }

test('Try it after an Update asks for a link to the NEW tree, never the one still on its way for the old tree', { skip, timeout: 60000 }, async () => {
  await fresh();
  await page.evaluate(() => { PASelfPub.start('aaaa1'); });
  await waitHeld(1); await page.evaluate((p) => window.answer(0, { preview: p }), preview('aaaa1', { tree: 'tree-before' }));
  await waitHeld(2); assert.match((await heldUrls())[1], /\/aaaa1\/try$/, 'CONTROL: the Try it link for the tree before the update is on its way');
  // The owner updates the change meanwhile (docs/adr/0050): a new verified tree, the same files (so the same preview hash).
  await page.evaluate(() => { PASelfPub.start('aaaa1'); });
  await waitHeld(3); await page.evaluate((p) => window.answer(2, { preview: p }), preview('aaaa1', { tree: 'tree-after' }));
  await page.waitForTimeout(300);
  const urls = await heldUrls();
  assert.equal(urls.filter((u) => /\/try$/.test(u)).length, 2, `a second link, for the new tree (requests: ${urls.join(' | ')})`);
  await page.evaluate(() => { window.answer(3, { url: '/selfpub-try/new/' }); window.answer(1, { url: '/selfpub-try/old/' }); });
  await page.waitForFunction(() => document.getElementById('spTryFrame'), null, { timeout: 5000 });
  await page.waitForTimeout(300);
  assert.match(await page.locator('#spTryFrame').getAttribute('src'), /\/selfpub-try\/new\/$/, 'the preview shows the updated tree');
  // A second tap for the SAME tree still shares one request and never reloads (nightly 2026-11-28).
  await page.evaluate(() => { PASelfPub.start('aaaa1'); });
  await waitHeld(5); await page.evaluate((p) => window.answer(4, { preview: p }), preview('aaaa1', { tree: 'tree-after' }));
  await page.waitForTimeout(300);
  assert.equal((await heldUrls()).length, 5, 'already open at this tree: no new link');
});

for (const [name, reply] of [['refused (TRY_FIRST)', { code: 'TRY_FIRST', error: 'TRY-FIRST-FOR-A' }], ['accepted', { status: { state: 'checking' } }]]) {
  test(`a late Publish answer (${name}) for one change never renders into another change's sheet`, { skip, timeout: 60000 }, async () => {
    await fresh();
    // Change A: Publish from its sheet; the answer is held.
    await page.evaluate(() => { PASelfPub.start('aaaa1'); });
    await waitHeld(1); await page.evaluate((p) => window.answer(0, { preview: p }), preview('aaaa1', { web: false, serverOnly: 'server only' }));
    await page.locator('#pubSheet #pubGo').waitFor({ timeout: 5000 });
    await page.click('#pubSheet #pubGo');
    await waitHeld(2); assert.match((await heldUrls())[1], /\/aaaa1\/publish$/);
    // The owner opens change B meanwhile: the same #pubSheet now shows B.
    await page.evaluate(() => { PASelfPub.start('bbbb2'); });
    await waitHeld(3); await page.evaluate((p) => window.answer(2, { preview: p }), preview('bbbb2', { web: false, serverOnly: 'server only' }));
    await page.waitForFunction(() => document.querySelector('#pubSheet #spSheetState[data-id="bbbb2"]'), null, { timeout: 5000 });
    const before = await page.locator('#pubSheet').innerHTML();
    // A's answer arrives late.
    await page.evaluate((r) => window.answer(1, r, r.code ? 409 : 202), reply);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#pubSheet #spSheetState').getAttribute('data-id'), 'bbbb2', 'CONTROL: B\'s sheet is on screen');
    assert.equal(await page.locator('#pubSheet #spSheetState').textContent(), '', 'no state line of A\'s in B\'s sheet');
    assert.equal(await page.locator('#pubSheet [data-sp="try"], #pubSheet [data-sp="update"]').count(), 0, 'no Try it / Update button that would act for A');
    assert.ok(await page.locator('#pubSheet').innerHTML() === before, 'B\'s sheet unchanged');
  });
}

test('the Try it request names the verified tree it is for (the server refuses any other)', { skip, timeout: 60000 }, async () => {
  await fresh();
  await page.evaluate(() => { PASelfPub.start('aaaa1'); });
  await waitHeld(1); await page.evaluate((p) => window.answer(0, { preview: p }), preview('aaaa1', { tree: 'tree-x' }));
  await waitHeld(2);
  assert.deepEqual(JSON.parse(await page.evaluate(() => window.held[1].body)), { tree: 'tree-x' });
});

test('a late token prompt for a self-publish never replaces an app Publish that re-filled the same sheet', { skip, timeout: 60000 }, async () => {
  await fresh();
  await page.evaluate(() => { PASelfPub.start('aaaa1'); });
  await waitHeld(1); await page.evaluate((p) => window.answer(0, { preview: p }), preview('aaaa1', { web: false, serverOnly: 'server only' }));
  await page.locator('#pubSheet #pubGo').waitFor({ timeout: 5000 });
  await page.click('#pubSheet #pubGo');
  await waitHeld(2);
  await page.evaluate(() => PAPublish.sheet('<p id="pubDone">app published</p>'));   // an app Publish's poll: the same element, no openSeq
  await page.evaluate(() => window.answer(1, { code: 'TOKEN_MISSING', error: 'token' }, 409));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.tokenShown), 0, 'no token prompt over the app\'s result');
  assert.equal(await page.locator('#pubSheet #pubDone').count(), 1);
});
