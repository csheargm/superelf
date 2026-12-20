// Two busy gaps the GPT review of v5.85.2 confirmed in the code (docs/TODO.md, ADR 0068): a page reloads by itself at a
// launch or a return only when nothing is busy, so anything the busy answer misses is lost on that reload.
//  G6. A FAILED save cleared the busy mark: Tasks' `saving`, Productivity Hub's `hubSaving`, Sunday Study's open editor
//      (Back saves and closes it even when the save failed). The edit lived only on the page and the next reload dropped it.
//      THE RULE NOW: PAStore (web/store.inline.html) counts each file's saves in flight and remembers whether the LAST one
//      sent failed; PABusy (web/busy.inline.html) reads that as a built in, like the focused box. So every app page that
//      saves through PAStore stays busy from the save until a later save of that file succeeds, watcher or not.
//  G7. A picture attached in the shell's composer (web/index.html `attachments`) with no typed text was not busy, nor a
//      picked file still uploading (the shell's + and 📷, PAChat's +). THE RULE NOW: every composer counts its chips AND
//      its uploads in flight.
// The browser proof (Chromium and WebKit): test/busy-gaps-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, SHELL, scriptOf, until, settle } from './helpers-app.mjs';
import { srcOf, boot, withHarness, saveFails, textOf, fileText, SHELL_SAVE_FAILED } from './helpers-sandbox-app.mjs';

const STORE = scriptOf(fs.readFileSync(path.join(ROOT, 'web', 'store.inline.html'), 'utf8'));
const BUSY = scriptOf(fs.readFileSync(path.join(ROOT, 'web', 'busy.inline.html'), 'utf8'));
const CHAT = fs.readFileSync(path.join(ROOT, 'web', 'chat-ui.inline.html'), 'utf8');
const ROOTS = ['workspace/apps', 'workspace.example/apps', 'shared-apps'];

// PAStore then PABusy, as web.mjs serves them on every app page; the shell is played by hand: each save waits for answer().
function storeAndBusy() {
  const listeners = [], pending = [];
  const shell = { postMessage: (m) => { if (m && m.pa === 'req') pending.push(m); } };
  const ctx = vm.createContext({ addEventListener: (t, fn) => { if (t === 'message') listeners.push(fn); }, parent: shell });
  vm.runInContext(STORE, ctx); vm.runInContext(BUSY, ctx);
  const answer = async (r) => { const m = pending.shift(); for (const fn of listeners) fn({ data: { pa: 'res', id: m.id, ...r }, source: shell }); await settle(); };
  return { ctx, pending, answer, busy: () => ctx.PABusy.busy() };
}

test('G6 unit: a PAStore save in flight is busy; a failed save stays busy until a later save of that file succeeds', async () => {
  const p = storeAndBusy(), f = p.ctx.PAStore.file('tasks.md', { parse: (t) => t });
  const loading = f.load(); await p.answer({ ok: false, code: 'not-found' }); await loading;
  assert.equal(p.busy(), false, 'read, nothing saved yet: idle');
  const s1 = f.save('one'); assert.equal(p.busy(), true, 'a save in flight');
  await p.answer({ ok: false, code: 'server-error', text: 'Server error' }); assert.match(await s1, /Server error/);
  assert.equal(p.busy(), true, 'the save failed: the edit lives only on this page, a reload would drop it');
  assert.equal(p.ctx.PAStore.unsaved(), true);
  const s2 = f.save('one two'); await p.answer({ ok: true }); assert.equal(await s2, '');
  assert.equal(p.busy(), false, 'a later save of the file succeeded: idle again');
});

test('G6 unit: only the LAST save sent decides; a refusal (file never read) sends nothing and is not busy', async () => {
  const p = storeAndBusy(), f = p.ctx.PAStore.file('hub.json');
  const loading = f.load(); await p.answer({ ok: true, text: '{}' }); await loading;
  const older = f.save({ n: 1 }), newer = f.save({ n: 2 });
  await p.answer({ ok: true }); assert.equal(p.busy(), true, 'the newer save is still out');
  await p.answer({ ok: false, code: 'network' }); await older; await newer;
  assert.equal(p.busy(), true, 'the newer (whole) save failed: an older success does not clear it');
  const a = f.save({ n: 3 }), b = f.save({ n: 4 });
  await p.answer({ ok: false, code: 'network' });   // the older of the two fails after...
  await p.answer({ ok: true }); await a; await b;   // ...and the newer, which carries every change, lands
  assert.equal(p.busy(), false, 'the newest save landed: idle');
  const q = storeAndBusy(), g = q.ctx.PAStore.file('x.json');
  const r = g.load(); await q.answer({ ok: false, code: 'server-error', text: 'Server error' }); await r;
  assert.match(await g.save({}), /not saved/); assert.equal(q.pending.length, 0, 'refused: nothing was sent');
  assert.equal(q.busy(), false, 'a refused save is not an edit in flight or failed (the app said "not saved"; the node is untouched)');
  const w = storeAndBusy();
  vm.runInContext("PABusy.watch(() => false); PAStore.unsaved = () => { throw new Error('x'); };", w.ctx);
  assert.equal(w.busy(), true, 'a store that cannot answer cannot prove the page idle (fail closed)');
});

// ── The apps' own flows, run as served (PATwoTap, PAStore, PALeave, PABusy first) against a real node:http server. ──
const busyOf = (app) => app.run('PABusy.busy()');
const TASKS_FILE = 'tasks.md';
for (const dir of ['workspace/apps', 'workspace.example/apps']) {
  test(`G6 ${dir}/tasks: a task added while the node fails its save keeps the page busy; the next save carries it to the node`, () => withHarness('tasks', async (h) => {
    h.put(TASKS_FILE, '## Today\n- [ ] Call Mom\n');
    const app = boot(srcOf(dir, 'tasks'), h.relay);
    const shown = () => app.run("document.getElementById('root').innerHTML");
    await until(() => /Call Mom/.test(shown()), 'the list is read');
    const add = (t) => { app.run("document.getElementById('add-input')").value = t; app.run("document.getElementById('add-btn')").onclick(); };
    h.state.fault = saveFails(TASKS_FILE);
    add('Buy milk');
    await until(() => SHELL_SAVE_FAILED.test(textOf(app, 'status')), 'the failure is on screen');
    assert.match(shown(), /Buy milk/, 'the edit is still on screen');
    assert.equal(busyOf(app), true, 'busy: a reload by itself would drop "Buy milk"');
    h.state.fault = null;
    add('Pay rent');
    await until(() => /Saved/.test(textOf(app, 'status')), 'saved');
    assert.match(fileText(h, TASKS_FILE), /Buy milk[\s\S]*Pay rent/, 'both edits reached the node');
    assert.equal(busyOf(app), false, 'saved: idle again');
  }));
}

const HUB_FILE = 'productivity-hub.json';
for (const dir of ROOTS) {
  test(`G6 ${dir}/productivity-hub: a task saved while the node fails keeps the page busy until a save lands`, () => withHarness('productivity-hub', async (h) => {
    h.put(HUB_FILE, JSON.stringify({ tasks: [], notes: [] }));
    const app = boot(srcOf(dir, 'productivity-hub'), h.relay);
    await until(() => textOf(app, 'clock-time') !== '', 'the first read has settled');
    const add = (t) => { app.run("document.getElementById('task-input')").value = t; app.run('addTask()'); app.clock.advance(60_000); };
    h.state.fault = saveFails(HUB_FILE);
    add('Call Mom');
    await until(() => SHELL_SAVE_FAILED.test(textOf(app, 'status')), 'the failure is on screen');
    assert.equal(busyOf(app), true, 'busy after the failed save (its own marks are all clear by now)');
    h.state.fault = null;
    add('Buy milk');
    await until(() => /Buy milk/.test(fileText(h, HUB_FILE)), 'the next save lands');
    await settle();
    assert.deepEqual(JSON.parse(fileText(h, HUB_FILE)).tasks.map((t) => t.text).sort(), ['Buy milk', 'Call Mom']);
    assert.equal(busyOf(app), false);
  }));
}

for (const dir of ['workspace/apps', 'workspace.example/apps']) {
  test(`G6 ${dir}/sunday-study: Back with the node failing the save closes the editor but the page stays busy`, () => withHarness('sunday-study', async (h) => {
    const stubs = { window: { addEventListener() {}, scrollTo() {} }, PA: { req: async () => ({ ok: true }) },
      PAChat: { fullscreen: () => ({ open() {} }) }, PASettings: { attach() {} } };
    const app = boot(srcOf(dir, 'sunday-study'), h.relay, stubs);
    await until(() => app.run('file.loaded'), 'the first read (none yet: a first run)');
    await app.els.new.on.click();
    app.run("document.getElementById('f-passage')").value = 'John 3';
    h.state.fault = saveFails('sunday-study.json');
    await app.els.back.on.click();
    assert.equal(app.run('cur'), null, 'the editor closed');
    assert.match(textOf(app, 'status'), SHELL_SAVE_FAILED);
    assert.equal(busyOf(app), true, 'busy: "John 3" is only on this page');
    h.state.fault = null;
    app.run('openStudy(data.studies[0])'); await app.els.save.on.click();
    assert.match(fileText(h, 'sunday-study.json'), /John 3/);
    assert.equal(busyOf(app), true, 'the editor is open again (its own watcher)');
    await app.els.back.on.click();
    assert.equal(busyOf(app), false, 'saved and closed: idle');
  }));
}

// ── G7: the shell's composer, as served (web/update.js shellBusy, read over the real globals it names). ──
function shellBusy({ text = '', attachments = [], uploading = 0, camBusy = false }) {
  const m = /shellBusy:(\(\)=>[^\n]*?),\n\s*onReply:/.exec(SHELL);
  assert.ok(m, 'the shell wires shellBusy');
  const ctx = vm.createContext({ $: (s) => (s === '#box' ? { value: text } : { querySelector: () => null }), document: { querySelector: () => null },
    attachments, attachingFiles: uploading, PAShellCam: { busy: () => camBusy } });
  return vm.runInContext(`(${m[1]})()`, ctx);
}
test('G7 unit: the shell composer with a picture and no text is busy, and so is a file or a 📷 shot still uploading', () => {
  assert.equal(shellBusy({}), false, 'an empty composer: idle (R14 control)');
  assert.equal(shellBusy({ text: 'hi' }), true);
  assert.equal(shellBusy({ attachments: [{ name: 'pic.jpg', path: 'uploads/pic.jpg' }] }), true, 'a picture and no text');
  assert.equal(shellBusy({ uploading: 1 }), true, 'a picked file still uploading');
  assert.equal(shellBusy({ camBusy: true }), true, 'a screen shot still uploading');
});

test('G7: PAChat counts its chips AND its uploads in flight; the shell counts the + and the 📷 uploads', () => {
  const w = /PABusy\.watch\(\(\)=>([^;]*)\);/.exec(CHAT);
  assert.ok(w, 'PAChat registers one watcher');
  for (const mark of ['sending', 'el.inp.value.trim()', 'atts.length>0', 'uploading>0']) assert.ok(w[1].includes(mark), `PAChat's watcher reads ${mark}`);
  assert.match(CHAT, /uploading\+\+; try\{ up=await window\.PAPhoto\.upload\(/, 'PAChat: an upload is counted from its start');
  assert.match(CHAT, /finally\{ uploading--; \}/, '...to its end, whatever the outcome');
  assert.match(SHELL, /attachingFiles\+\+; try\{/, 'the shell\'s +: counted from the pick');
  assert.match(SHELL, /\} finally\{ attachingFiles--; \}/);
  assert.match(SHELL, /busy:\(\)=>busy/, 'PAShellCam says when a shot is on its way');
});

// ── Scans (known limits: regexes over the source; the flows above are the proof) ──
// Every composer list a file is pushed onto ({name: ...}) is read by a busy check. web/summary-images is not a composer
// (pictures a summary sends, built and sent in one call). A new composer list fails here until its busy check reads it.
test('scan G7: every list a picked or captured file goes onto is read by a busy check', () => {
  const NOT_COMPOSERS = new Set(['web/summary-images.inline.html']);
  const reads = { 'web/chat-ui.inline.html': /PABusy\.watch\(\(\)=>[^;]*\b(\w+)\.length>0/, 'web/index.html': /shellBusy:\(\)=>[^\n]*\b(\w+)\.length>0/ };
  const src = { 'web/index.html': SHELL };
  const seen = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'web')).filter((x) => /\.(html|js)$/.test(x)).map((x) => `web/${x}`)) {
    const t = src[f] || fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/\b(\w+)\.push\(\{ ?name:/g)) {
      if (NOT_COMPOSERS.has(f)) continue;
      seen.push(`${f}:${m[1]}`);
      assert.ok(reads[f], `${f}: a file goes onto ${m[1]} but no busy check is known for this file (add one, and here)`);
      const r = reads[f].exec(t); assert.ok(r && r[1] === m[1], `${f}: the busy check reads ${m[1]}.length (it reads ${r && r[1]})`);
    }
  }
  assert.deepEqual([...new Set(seen)].sort(), ['web/chat-ui.inline.html:atts', 'web/index.html:attachments'], 'R14: the scan found both composers');
});

// Every app page that tells PABusy it is busy: a write it awaits that is NOT a PAStore file save (PAStore's own built-in
// covers those) must be one reviewed below, with what keeps it busy after a failure. A new one fails until reviewed.
const OWN_WRITES = {
  // the Journal: writeIndexNow (S.iDirty on failure, its watcher), writeNote (PANote's guard: failed = unsaved), the two
  // Settings prompts (the dialog keeps the typed text and says so), the tombstone (no edit lost) and the boot migration
  // (notebook.json kept; retried at the next boot).
  notes: { 'DATA.write': [6, 10], "kind:'save-data'": [1] },   // the one kind:'save-data' is DATA.write's own request
  // Smart Notebook (not touched here): the page (PANote.saveOutcome → its guard), the PDF import's pages and texts (an
  // import stopped mid-way is listed "stopped at k/n", ADR 0067), the tombstone; face.json is a derived tile value.
  'smart-notebook': { "PA.req('save-data'": [5] },
  'sunday-study': { "PA.req('save-data'": [1] },   // face.json: a count shown on the home tile, rebuilt by the next save
  tasks: { 'paSaveData(': [2], "kind:'save-data'": [1] },   // the helper itself and face.json (the same tile count)
};
test('scan G6: every app page with a busy watcher saves through PAStore or through a reviewed write', () => {
  const seen = new Set();
  for (const root of ROOTS) {
    const dir = path.join(ROOT, root); if (!fs.existsSync(dir)) continue;
    for (const slug of fs.readdirSync(dir)) {
      const f = path.join(dir, slug, 'index.html'); if (!fs.existsSync(f)) continue;
      const t = fs.readFileSync(f, 'utf8'); if (!/PABusy\.watch\(/.test(t)) continue;
      seen.add(slug);
      for (const kind of ['DATA.write', "PA.req('save-data'", 'paSaveData(', "kind:'save-data'"]) {
        const n = t.split(kind).length - 1; if (!n) continue;
        const ok = OWN_WRITES[slug] && OWN_WRITES[slug][kind];
        assert.ok(ok && ok.includes(n), `${root}/${slug}: ${n} × ${kind}, not reviewed: what keeps the page busy when it fails?`);
      }
    }
  }
  for (const slug of ['notes', 'productivity-hub', 'smart-notebook', 'sunday-study', 'tasks']) assert.ok(seen.has(slug), `R14: the scan saw ${slug}`);
  assert.match(BUSY, /PAStore\.unsaved\(\)/, 'PABusy reads PAStore\'s saves as a built in, on every page');
});
