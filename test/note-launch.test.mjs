// 启动预览 · The Journal's launch preview from this device (ADR 0060 P4, switch offline.journal_preview).
// 1. The shell's `peek` read through the REAL broker (helpers-shell-broker) on in-memory IndexedDB against a real node:
//    switch off → 'off' with no store read and no node request; on → this device's newest copy (a dirty local row first,
//    then the newer of a local row and the mirror), never the node.
// 2. PANoteLaunch (web/note-launch.inline.html): only a WHOLE note shows; the node's own read settling first shows
//    nothing; settle() opens, offers or leaves the node's note as decision 4 says.
// 3. The Journal's wiring (workspace/apps/notes): the list read starts before the copy is asked for; the copy is read
//    with peek, never through DATA (makeReader), so it marks no path known; the copy's list is never written.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { loadShellBroker } from './helpers-shell-broker.mjs';
import { fakeIndexedDB, settle } from './helpers-offline.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { offlineSettings, CACHE_FIRST_DEFAULTS } from '../lib/offline.mjs';
import { ROOT } from './helpers-app.mjs';

const NB1 = '{"pages":[{"id":"a","pageHtml":"one"}]}', NB2 = '{"pages":[{"id":"a","pageHtml":"two"}]}';
let web, root, port, base, ids = 0;
// A counting stand-in in front of the node: every request the broker sends is logged (the switch-off control).
let proxy, seen = [];
before(async () => {
  port = await freePort(); root = mkWebRoot({ port }); web = startWeb(root); await waitReady(port);
  proxy = http.createServer((req, res) => { seen.push(req.url);
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers }, (u) => { res.writeHead(u.statusCode, u.headers); u.pipe(res); });
    req.pipe(up); });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${proxy.address().port}`;
});
after(async () => { proxy.close(); await stopWeb(web); rmTemp(root); });
const DATA = () => path.join(root, 'workspace', 'data', 'journal');
const shell = (o = {}) => loadShellBroker(base, { token: OWNER_TOKEN, timers: fakeClock(), offline: { idb: o.idb, lsIdb: o.lsIdb, cacheFirst: o.cfg === undefined ? CACHE_FIRST_DEFAULTS : o.cfg } });
async function ask(sh, m) { const id = 'p' + (++ids); await sh.post({ id, ...m }); await settle(); return sh.reply(id); }
const peek = (sh, p) => ask(sh, { kind: 'data', path: p, peek: true });

test('the switch: journal_preview is a boolean with true ON; a non-boolean is refused at load', () => {
  assert.equal(CACHE_FIRST_DEFAULTS.journal_preview, true);
  assert.equal(offlineSettings({ journal_preview: false }).journal_preview, false);
  assert.throws(() => offlineSettings({ journal_preview: 'yes' }), /journal_preview must be true or false/);
});

test('switch OFF: a peek answers "off" at once, reads no store and sends no request to the node', async () => {
  const f = fakeIndexedDB(), sh = shell({ idb: f.idb, lsIdb: fakeIndexedDB().idb, cfg: null });   // no remembered config = the OFF values
  fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), 'entry-off.json'), NB1);
  await ask(sh, { kind: 'data', path: 'entry-off.json' });   // a node read: mirrored on this device
  const ops = f.state.ops.length; seen = [];
  const r = await peek(sh, 'entry-off.json');
  assert.equal(r.ok, false); assert.equal(r.code, 'off');
  assert.deepEqual(seen, [], 'no request reached the node'); assert.equal(f.state.ops.length, ops, 'and no IndexedDB read ran');
});

test('switch ON: a peek answers the mirror copy and never the node; a path not on this device misses', async () => {
  const sh = shell({ idb: fakeIndexedDB().idb });
  fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), 'entry-on.json'), NB1);
  assert.equal((await ask(sh, { kind: 'data', path: 'entry-on.json' })).text, NB1, 'CONTROL: read once from the node');
  fs.writeFileSync(path.join(DATA(), 'entry-on.json'), NB2);   // another device changed it on the node
  seen = [];
  const r = await peek(sh, 'entry-on.json');
  assert.deepEqual({ ok: r.ok, text: r.text, local: r.local, peek: r.peek }, { ok: true, text: NB1, local: true, peek: true }, 'this device\'s copy');
  assert.deepEqual(seen, [], 'the node was not asked');
  const miss = await peek(sh, 'entry-never.json');
  assert.equal(miss.ok, false); assert.equal(miss.code, 'not-here');
});

test('switch ON: a dirty local row (an edit not yet on the node) wins over the mirror copy', async () => {
  const sh = shell({ idb: fakeIndexedDB().idb, lsIdb: fakeIndexedDB().idb });
  fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), 'entry-d.json'), NB1);
  await ask(sh, { kind: 'data', path: 'entry-d.json' });
  const w = await ask(sh, { kind: 'save-data', path: 'entry-d.json', data: NB2 });
  assert.equal(w.local, true, 'CONTROL: the save is a dirty row on this device');
  seen = [];
  const r = await peek(sh, 'entry-d.json');
  assert.equal(JSON.parse(r.text).pages[0].pageHtml, 'two'); assert.deepEqual(seen, []);
});

// ── PANoteLaunch, run as inlined (no DOM: the line is not used here) ──
const COMP = fs.readFileSync(path.join(ROOT, 'web', 'note-launch.inline.html'), 'utf8');
const SCRIPT = COMP.slice(COMP.indexOf('<script id="pnl-script">') + 24, COMP.lastIndexOf('</script>'));
function component() {
  const listeners = {}, made = [];
  const win = { addEventListener: (t, fn) => { listeners[t] = fn; } };
  const doc = { createElement: () => { const el = { classList: new Set(), setAttribute() {}, addEventListener: (t, fn) => { el.onTap = fn; } };
    el.classList.add = (...c) => c.forEach((x) => Set.prototype.add.call(el.classList, x)); el.classList.remove = (...c) => c.forEach((x) => Set.prototype.delete.call(el.classList, x));
    el.classList.contains = (x) => Set.prototype.has.call(el.classList, x); made.push(el); return el; } };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', SCRIPT)(win, doc);
  return { L: win.PANoteLaunch, press: () => listeners.pointerdown && listeners.pointerdown(), made };
}
const IDX = JSON.stringify({ v: 1, entries: [{ id: 'old', updated: 1 }, { id: 'last', updated: 9 }] });
const hooks = (store, extra = {}) => ({ listPath: 'journal.json', entryPath: (id) => `entry-${id}.json`,
  peek: async (p) => (p in store ? { ok: true, text: store[p], local: true } : { ok: false, code: 'not-here' }),
  pick: async (es) => ({ id: es.slice().sort((a, b) => b.updated - a.updated)[0].id, page: 0 }),
  decode: (m) => { try { return JSON.parse(m.text); } catch { return null; } }, ...extra });

test('copy(): the list and the WHOLE last note from this device; any miss shows nothing', async () => {
  const { L } = component(), never = new Promise(() => {});
  const c = await L.copy({ ...hooks({ 'journal.json': IDX, 'entry-last.json': NB1 }), until: never });
  assert.equal(c.id, 'last'); assert.equal(c.nb.pages[0].pageHtml, 'one'); assert.equal(c.entries.length, 2);
  assert.equal(await L.copy({ ...hooks({ 'journal.json': IDX }), until: never }), null, 'the note is not on this device: no copy');
  assert.equal(await L.copy({ ...hooks({ 'journal.json': IDX, 'entry-last.json': '{"pages":[]}' }), until: never }), null, 'a note with no page is no copy');
  assert.equal(await L.copy({ ...hooks({ 'entry-last.json': NB1 }), until: never }), null, 'no list here: no copy');
});

test('copy(): the node\'s own list read settling first means no copy shows (a fast link never flashes the copy)', async () => {
  const { L } = component();
  const c = await L.copy({ ...hooks({ 'journal.json': IDX, 'entry-last.json': NB1 }, { peek: () => new Promise((r) => setTimeout(() => r({ ok: true, text: IDX }), 30)) }), until: Promise.resolve() });
  assert.equal(c, null);
});

// Review 2026-12-16 round 2: on a fast link the copy's device read and drawing made the pen 7 ms later than origin/main.
test('copy(): the node gets GRACE_MS head start; its list answering in it → no copy, no device read of the note, its note read started', async () => {
  const { L } = component(); assert.ok(L.GRACE_MS > 0);
  const asked = [], early = [], store = { 'journal.json': IDX, 'entry-last.json': NB1 };
  const fast = await L.copy({ ...hooks(store, { peek: async (p) => { asked.push(p); return { ok: true, text: store[p], local: true }; } }),
    early: (id) => early.push(id), until: new Promise((r) => setTimeout(r, 20)) });
  assert.equal(fast, null, 'the list answered in the head start: no copy');
  assert.deepEqual(asked, ['journal.json'], 'the big note was never read from the device');
  assert.deepEqual(early, ['last'], 'CONTROL: the node\'s read of the note started at once');
  const t0 = Date.now(), slow = await L.copy({ ...hooks(store), until: new Promise(() => {}) });
  assert.equal(slow.id, 'last', 'the node is silent: the copy shows');
  assert.ok(Date.now() - t0 >= L.GRACE_MS - 5, 'and not before the head start ran out');   // 5 ms: timer slack
});

test('start()/settle(): the same note → nothing more; untouched → the host opens the node\'s note; touched → one line offers it', async () => {
  const run = async (press, lastId, moved = false) => {
    const { L, press: doPress, made } = component(); let opened = null;
    const e = await L.start({ ...hooks({ 'journal.json': IDX, 'entry-last.json': NB1 }), host: () => ({ appendChild() {} }),
      show: () => ({ opening: Promise.resolve(), moved: () => moved }) }, new Promise(() => {}));
    if (press) doPress();
    const r = await e.settle(lastId, (id) => { opened = id; });
    return { r, opened: () => opened, made, L };
  };
  assert.equal((await run(false, 'last')).r, true, 'the copy was the node\'s last note too: no second open');
  assert.equal((await run(true, 'other', true)).r, true, 'the user opened another note meanwhile: left alone');
  assert.equal((await run(false, 'other')).r, false, 'nobody touched it: the host opens the node\'s note');
  const t = await run(true, 'other');
  assert.equal(t.r, true); assert.equal(t.made.length, 1, 'one line'); assert.ok(t.made[0].classList.contains('on'));
  assert.equal(t.made[0].textContent, t.L.TXT.newer); assert.equal(t.L.TXT.newer, '有新版本，点按显示 · Newer version, tap to show', 'Chinese first');
  assert.equal(t.opened(), null, 'the page stays until the line is tapped');
  t.made[0].onTap({ stopPropagation() {} }); assert.equal(t.opened(), 'other');
});

// ── The Journal's wiring (source pins: the copy never meets makeReader, the list is never written from it) ──
const J = fs.readFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', 'index.html'), 'utf8');
const UI = fs.readFileSync(path.join(ROOT, 'web', 'note-ui.inline.html'), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
test('the Journal: the list read starts BEFORE the copy is asked for (switch off: the same requests, same order)', () => {
  const boot = between(J, 'async function boot(){', '// ── The index-wipe defect');
  assert.ok(boot.indexOf('const idxRead=DATA.read(IDX_PATH);') >= 0 && boot.indexOf('const idxRead=DATA.read(IDX_PATH);') < boot.indexOf('PANoteLaunch.start('));
});
test('the copy is read with peek only: no DATA call in the launch hooks, so no path becomes known and no save base', () => {
  const hooksSrc = between(J, 'function paPeek(path)', '// ── Boot + one-time migration');
  assert.ok(!/DATA\.(read|write|fresh)/.test(hooksSrc), 'the hooks never touch makeReader');
  assert.match(hooksSrc, /peek:true/);
  assert.match(hooksSrc, /strict:true/, 'the copy opens STRICT: read-only for ink and typed text');
});
test('the copy\'s list is never written: writeIndexNow refuses while S.copyIdx, with a visible notice (R5)', () => {
  const w = between(J, 'async function writeIndexNow(removeAssistant){', 'function scheduleIndex(');
  assert.match(w, /if\(S\.copyIdx\)\{[^}]*paNotice\([^}]*return \{ok:false/);
  assert.ok(w.indexOf('if(S.copyIdx)') < w.indexOf('DATA.write('), 'before any write');
  const boot = between(J, 'async function boot(){', '// Open the MOST RECENTLY EDITED note');
  assert.ok(boot.indexOf('S.copyIdx=false;') > 0 && boot.indexOf('S.copyIdx=false;') < boot.indexOf('DATA.write('), 'the node\'s list replaces the copy before the first write');
});
test('the engine: a strict copy takes no ink of any tool, and no typing at the end of the open', () => {
  assert.match(UI, /const inkBlocked=\(\)=>previewing\?\(!!strictPv\|\|/);
  assert.match(UI, /function enterTextMode\(noFocus\)\{\n\s*if\(strictPv&&previewing\) return;/, 'Text mode waits for the note');
  assert.match(UI, /const keepCopy=out\.status===LOAD_STATUS\.failed&&!!strictPv&&previewing;\n\s*if\(keepCopy\)\{ strictPv\.kept=true;/, 'a failed read keeps the copy, read-only, and says why');
});

// ── Review 2026-12-16 (round 1): the list gate, the early read, the guards while the list is the copy, the title ──
test('start(): the pad\'s hold settles with the node\'s list: true on settle(), the reason on failed(); early(id) gets the picked note first', async () => {
  const mk = async () => { const { L } = component(); const calls = []; let hold = null;
    const store = { 'journal.json': IDX, 'entry-last.json': NB1 };
    const e = await L.start({ ...hooks(store, { peek: async (p) => { calls.push('peek ' + p); return p in store ? { ok: true, text: store[p] } : { ok: false }; } }),
      early: (id) => calls.push('early ' + id), host: () => ({ appendChild() {} }),
      show: (c, h) => { hold = h; return { opening: Promise.resolve(), moved: () => false }; } }, new Promise(() => {}));
    return { e, calls, hold: () => hold };
  };
  const a = await mk();
  assert.deepEqual(a.calls, ['peek journal.json', 'early last', 'peek entry-last.json'], 'the node\'s read of the note starts before the device read of it');
  let v = 'pending'; a.hold().then((x) => { v = x; }); await settle();
  assert.equal(v, 'pending', 'no ink until the node\'s list answered');
  await a.e.settle('last', () => {}); await settle(); assert.equal(v, true, 'the list is usable: the pen may write');
  const b = await mk(); let w = null; b.hold().then((x) => { w = x; });
  await b.e.failed('列表读取超时 · timed out'); await settle(); assert.equal(w, '列表读取超时 · timed out', 'the list failed: the copy stays read-only and says why');
});
test('the Journal, while the list is the copy: nothing opens a note or changes the list (listWait), with a visible notice', () => {
  const lw = between(J, 'function listWait(){', '\n');
  assert.match(lw, /if\(!S\.copyIdx\) return '';[^\n]*paNotice\(/);
  for (const [a, b] of [['async function openNow(', 'const seq'], ['async function newEntry(', 'const seq'], ['onRename:async', 'entryById'], ['onPin:async', 'entryById'],
    ['async function deleteById(', 'entryById'], ['saveNote:async(', 'if(runId']]) assert.match(between(J, a, b), /listWait\(\)/, `${a} waits for the node's list`);
});
test('the Journal: the title is set from the node\'s last note only when the pad shows it; load() takes the early read of the same note', () => {
  assert.match(J, /if\(curId===\(last\?last\.id:null\)\)\{ if\(last\) pad\.setTitle\(displayTitle\(last\)\);\n\s*else \{ blankAt=Date\.now\(\); pad\.setTitle\(blankTitle\(\)\); \} \}/);
  assert.match(J, /return er&&er\.id===curId\?er\.p:loadNote\(curId\);/);
});
test('the engine: a strict copy unlocks only through strictRelease (the host\'s hold); the line\'s curtain says why the pen waits', () => {
  assert.match(UI, /if\(strictPv&&!strictPv\.newer\) strictRelease\(seq\);/);
  assert.ok(!/strictEnd\(true\);   \/\/ the node answered/.test(UI), 'no unlock that skips the hold');
  assert.match(UI, /&&!sameOnScreen\(NB,clean\)\)\{ strictNewer\(out,clean\);/, 'the pages on screen unchanged: no line, the pen is not held');
  assert.match(UI, /lockMsg\.textContent=window\.PANoteLaunch\?PANoteLaunch\.TXT\.tapToWrite:''/);
});
