// Two busy gaps the GPT review of v5.85.2 confirmed in the code (docs/TODO.md, ADR 0068): a page reloads by itself at a
// launch or a return only when nothing is busy, so anything the busy answer misses is lost on that reload.
//  G6. A FAILED save cleared the busy mark: Tasks' `saving`, Productivity Hub's `hubSaving`, Sunday Study's open editor
//      (Back saves and closes it even when the save failed), and Diabetes and the Bible had no mark at all. The edit lived
//      only on the page and the next reload dropped it. THE RULE NOW (ADR 0068 item 10): the shell's broker records every
//      app data write per page and path (web/app-frame.js appFrameSave), and the shell's busy check reads it: busy from
//      the save until a later save of that path lands. No app carries any of it (test/broker-save-record.test.mjs has the
//      record's rules; test/save-backstop-scan.test.mjs fails on any app write that does not pass through it).
//  G7. A picture attached in the shell's composer (web/index.html `attachments`) with no typed text was not busy, nor a
//      picked file still uploading (the shell's + and 📷, PAChat's +). THE RULE NOW: every composer counts its chips AND
//      its uploads in flight.
// The browser proof (Chromium and WebKit): test/busy-gaps-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, SHELL, until, settle } from './helpers-app.mjs';
import { srcOf, boot, withHarness, saveFails, textOf, fileText, SHELL_SAVE_FAILED } from './helpers-sandbox-app.mjs';

const CHAT = fs.readFileSync(path.join(ROOT, 'web', 'chat-ui.inline.html'), 'utf8');
const ROOTS = ['workspace/apps', 'workspace.example/apps', 'shared-apps'];

// ── The apps' own flows, run as served (PATwoTap, PAStore, PALeave, PABusy first) against a real node:http server. ──
// What the shell's busy check sees of the page: the broker's record of its saves (the relay IS the shell's broker), or
// the page's own answer (PABusy: the focused box and the app's watchers).
const busyOf = (app, h) => h.relay.broker.unsaved() || app.run('PABusy.busy()');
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
    assert.equal(busyOf(app, h), true, 'busy: a reload by itself would drop "Buy milk"');
    h.state.fault = null;
    add('Pay rent');
    await until(() => /Saved/.test(textOf(app, 'status')), 'saved');
    assert.match(fileText(h, TASKS_FILE), /Buy milk[\s\S]*Pay rent/, 'both edits reached the node');
    assert.equal(busyOf(app, h), false, 'saved: idle again');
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
    assert.equal(busyOf(app, h), true, 'busy after the failed save (its own marks are all clear by now)');
    h.state.fault = null;
    add('Buy milk');
    await until(() => /Buy milk/.test(fileText(h, HUB_FILE)), 'the next save lands');
    await settle();
    assert.deepEqual(JSON.parse(fileText(h, HUB_FILE)).tasks.map((t) => t.text).sort(), ['Buy milk', 'Call Mom']);
    assert.equal(busyOf(app, h), false);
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
    assert.equal(busyOf(app, h), true, 'busy: "John 3" is only on this page');
    h.state.fault = null;
    app.run('openStudy(data.studies[0])'); await app.els.save.on.click();
    assert.match(fileText(h, 'sunday-study.json'), /John 3/);
    assert.equal(busyOf(app, h), true, 'the editor is open again (its own watcher)');
    await app.els.back.on.click();
    assert.equal(busyOf(app, h), false, 'saved and closed: idle');
  }));
}

// Diabetes saves through its own helper (storeWrite → pa('save-data')) and has no watcher: before the backstop a failed
// save left PABusy idle and a return reloaded the reading away (tried on the test machine, Chromium and WebKit).
const DIABETES_FILE = 'readings.json';
for (const dir of ['workspace/apps', 'workspace.example/apps']) {
  test(`G6 ${dir}/diabetes: a reading saved while the node fails keeps the page busy; the next save lands it`, () => withHarness('diabetes', async (h) => {
    h.put(DIABETES_FILE, { readings: [], a1c: [] });
    const app = boot(srcOf(dir, 'diabetes'), h.relay, { location: { href: 'http://x/' } });
    await until(() => h.state.gets.some((g) => g.endsWith(DIABETES_FILE)), 'the log is read'); await settle();
    const add = async (v) => { app.run("document.getElementById('inVal')").value = String(v); await app.run("document.getElementById('addBtn')").onclick(); };
    h.state.fault = saveFails(DIABETES_FILE);
    await add(123);
    assert.doesNotMatch(fileText(h, DIABETES_FILE), /123/, 'the save really failed (R14)');
    assert.equal(app.run('PABusy.busy()'), false, 'the page itself says idle: what the reload used to trust');
    assert.equal(busyOf(app, h), true, 'busy: the reading is only on this page');
    h.state.fault = null;
    await add(140);
    assert.deepEqual(JSON.parse(fileText(h, DIABETES_FILE)).readings.map((r) => r.val), [123, 140], 'both readings reached the node');
    assert.equal(busyOf(app, h), false, 'saved: idle');
  }));
}

test('G6: the shell\'s busy check reads the broker\'s record (web/update.js heldPages)', () => {
  assert.match(SHELL, /heldPages:\(\)=>appFramesHeld\.size>0\|\|appFrameUnsaved\(\),/);
});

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
