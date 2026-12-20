// The automatic update reload, simplified (docs/adr/0068, web/update.js autoReloadWhy + makeUpdate): a page reloads
// itself to a newer build ONLY at launch or on a return to the page, with the /api/build answer in hand, no press, touch
// or key since, nothing unsaved or in flight, and once per build in a tab. Every other newer build shows the line.
// The rule runs pure here, then through makeUpdate on fakes, then the wiring is pinned in the composed shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';
import { offlineSettings, CACHE_FIRST_DEFAULTS, UPDATE_POLL_MIN_MS } from '../lib/offline.mjs';

const BLOCK = between(SHELL, '/* ══ PA_UPDATE_BEGIN', 'PA_UPDATE_END ══ */');
const CORE = BLOCK.slice(0, BLOCK.indexOf('// Which app is open'));
// eslint-disable-next-line no-new-func
const M = new Function(`${CORE}\nreturn { autoReloadWhy, makeUpdate, UPDATE_POLL_FLOOR_MS, AUTO_RELOADED_KEY };`)();

const OLD = '管家 · v5.0.0+3 · aaaaaaa', NEW = 'v5.0.0+4 · bbbbbbb';
const ALL = { on: true, build: NEW, running: OLD, prompt: false, moment: true, input: false, busy: false, reloadedTo: null };

test('the rule, pure: all hold → reload; each condition alone stops it, with its reason', () => {
  assert.equal(M.autoReloadWhy(ALL), 'reload');
  const cases = [
    [{ on: false }, 'off', 'the off switch (offline.auto_update false)'],
    [{ build: null }, 'unread', '(b) no answer: offline, the node unreachable, the limit'],
    [{ build: '' }, 'unread', '(b) an empty answer'],
    [{ build: 'v5.0.0+3 · aaaaaaa' }, 'same', 'the same build'],
    [{ prompt: true }, 'prompt', 'this load followed an update reload'],
    [{ moment: false }, 'moment', '(a) not at launch or a return, or hidden since'],
    [{ input: true }, 'input', '(c) a press, touch or key since'],
    [{ busy: true }, 'busy', '(d) unsaved or in flight'],
    [{ reloadedTo: NEW }, 'done', '(e) already reloaded itself to this build in this tab'],
    [{ reloadedTo: false }, 'done', '(e) the mark cannot be kept (storage blocked): never by itself'],
  ];
  for (const [o, why, what] of cases) assert.equal(M.autoReloadWhy({ ...ALL, ...o }), why, what);
  assert.equal(M.autoReloadWhy({ ...ALL, reloadedTo: 'v5.0.0+2 · ccccccc' }), 'reload', 'a mark for ANOTHER build does not stop this one');
  assert.equal(M.autoReloadWhy({ ...ALL, on: true, build: null, moment: true }), 'unread', 'unreachable never reloads, whatever else holds');
});

// makeUpdate on fakes: a node answer (or an Error), an app that answers busy, a sessionStorage-like mark, a stepped clock.
function page({ server = { version: NEW }, on = true, app = null, shell = false, store = new Map(), blocked = false, ready = async () => true } = {}) {
  const log = { reloads: 0, ready: 0, node: [], marks: [], prepared: 0 };
  let reply = null;
  const d = {
    loaded: () => OLD, heldPages: () => false, shellBusy: () => shell,
    fetchJson: async () => { if (server instanceof Error) throw server; return server; },
    frameWin: () => (app ? { postMessage: () => Promise.resolve().then(() => reply && reply({ kind: 'pa-busy', busy: app.busy })) } : null),
    onReply: (fn) => { reply = fn; return () => { reply = null; }; },
    reload: () => { log.reloads++; }, markReady: () => { log.ready++; },
    setTimeout: () => 0, clearTimeout: () => {},
    auto: () => on,
    reloadedTo: () => (blocked ? false : store.get(M.AUTO_RELOADED_KEY) ?? null),
    markReloaded: (v) => { log.marks.push(v); if (blocked) return false; store.set(M.AUTO_RELOADED_KEY, v); return true; },
    node: (v) => log.node.push(v),
    prepare: () => { log.prepared++; return ready(); },
  };
  return { u: M.makeUpdate(d), log, store };
}
const at = (m = {}) => ({ moment: () => ({ moment: true, input: false, ...m }) });

test('(a)-(e) through makeUpdate: all hold → ONE reload and the mark; each blocker → the line, no reload, no mark', async () => {
  const ok = page(); assert.equal(await ok.u.check(at()), 'reloaded');
  assert.deepEqual([ok.log.reloads, ok.log.ready, ok.log.marks], [1, 0, [NEW]], 'the mark is written right before the reload');
  for (const [name, p, o] of [
    ['(a) the poll: no moment', page(), {}],
    ['(a) hidden since the moment', page(), at({ moment: false })],
    ['(c) a tap since', page(), at({ input: true })],
    ['(d) the app has unsaved work', page({ app: { busy: true } }), at()],
    ['(d) a draft in the composer', page({ shell: true }), at()],
    ['off switch', page({ on: false }), at()],
    ['storage blocked', page({ blocked: true }), at()],
  ]) {
    assert.equal(await p.u.check(o), 'ready', name);
    assert.deepEqual([p.log.reloads, p.log.ready], [0, 1], `${name}: the line, no reload`);
    if (name !== 'storage blocked') assert.deepEqual(p.log.marks, [], `${name}: no mark written`);
  }
});

test('(c) a tap DURING the app\'s busy answer stops the reload: the moment is read again after the wait', async () => {
  let input = false;
  const p = page({ app: { busy: false } });
  const c = p.u.check({ moment: () => ({ moment: true, input }) });
  await Promise.resolve(); await Promise.resolve();
  input = true;   // the user taps while the app is asked
  assert.equal(await c, 'ready');
  assert.deepEqual([p.log.reloads, p.u.last()], [0, 'input']);
});

test('a reload by itself that is refused at the last step (a queue drain began) shows the line; it is never kept for later', async () => {
  const p = page(); let asked = null;
  const u = M.makeUpdate({ loaded: () => OLD, heldPages: () => false, shellBusy: () => false, frameWin: () => null, onReply: () => () => {},
    fetchJson: async () => ({ version: NEW }), reload: (o) => { asked = o; return false; }, markReady: () => { p.log.ready++; },
    setTimeout: () => 0, clearTimeout: () => {}, auto: () => true, reloadedTo: () => null, markReloaded: () => true, node: () => {}, prepare: async () => true });
  assert.equal(await u.check(at()), 'ready');
  assert.deepEqual([asked, p.log.ready, u.last()], [{ auto: true }, 1, 'done']);
});

// Release check of fix/busy-gaps (boot-first-e2e "shell slower than the shell limit", both engines): the shell asked
// the worker for the build "v… · id" while the shell's x-pa-build header carries the id alone, so a launch's late
// shell never matched and the 6 s case missed its reload. The worker must be asked for /api/build's `build`.
test('prepare is asked for the node\'s build id (what x-pa-build carries), never the version line', async () => {
  const asked = [];
  const mk = (server) => M.makeUpdate({ loaded: () => OLD, heldPages: () => false, shellBusy: () => false, frameWin: () => null, onReply: () => () => {},
    fetchJson: async () => server, reload: () => true, markReady: () => {}, setTimeout: () => 0, clearTimeout: () => {}, auto: () => true,
    reloadedTo: () => null, markReloaded: () => true, node: () => {}, prepare: async (b) => { asked.push(b); return true; } });
  assert.equal(await mk({ version: NEW, build: 'bbbbbbb' }).check(at()), 'reloaded');
  assert.equal(await mk({ version: NEW }).check(at()), 'reloaded');
  assert.deepEqual(asked, ['bbbbbbb', ''], 'the id; no id: \'\' (the worker then checks no build)');
});

test('(b) unreachable or malformed: no reload, no line, no loop; Settings is told the build cannot be read', async () => {
  for (const server of [new Error('offline'), { nope: 1 }]) {
    const p = page({ server });
    assert.ok(['error', 'unknown'].includes(await p.u.check(at())));
    assert.deepEqual([p.log.reloads, p.log.ready, p.log.node], [0, 0, [null]], 'never a guess');
  }
  const same = page({ server: { version: 'v5.0.0+3 · aaaaaaa' } });
  assert.equal(await same.u.check(at()), 'same');
  assert.deepEqual(same.log.node, ['v5.0.0+3 · aaaaaaa'], 'Settings gets the node\'s build');
});

test('(e) one automatic reload per build in a tab: the node still serves the old shell after it → the line, not a second reload', async () => {
  const store = new Map();
  const first = page({ store }); assert.equal(await first.u.check(at()), 'reloaded');
  const again = page({ store });   // the next load of the same tab, still on the old build
  assert.equal(await again.u.check(at()), 'ready');
  assert.deepEqual([again.log.reloads, again.u.last()], [0, 'done']);
  const next = page({ store, server: { version: 'v5.0.0+5 · ddddddd' } });   // a later deploy: a new build may reload once
  assert.equal(await next.u.check(at()), 'reloaded');
});

test('a launch or return check that finds the poll\'s check in flight waits for it and keeps its moment', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const p = page(); let calls = 0;
  const real = { version: NEW };
  const u = M.makeUpdate({ ...{ loaded: () => OLD, heldPages: () => false, shellBusy: () => false, frameWin: () => null, onReply: () => () => {},
    reload: () => { p.log.reloads++; }, markReady: () => { p.log.ready++; }, setTimeout: () => 0, clearTimeout: () => {},
    auto: () => true, reloadedTo: () => null, markReloaded: () => true, node: () => {}, prepare: async () => true },
  fetchJson: async () => { calls++; if (calls === 1) await gate; return real; } });
  const poll = u.check();
  assert.equal(await u.check(), 'busy-checking', 'a second poll is not doubled');
  const moment = u.check(at());
  release();
  assert.equal(await poll, 'ready', 'the poll shows the line');
  assert.equal(await moment, 'reloaded', 'the return check asked again and reloaded');
  assert.equal(calls, 2);
});

test('config: offline.auto_update and offline.update_poll_ms, read at use time; 2 min by default; the floor is shared', () => {
  assert.equal(CACHE_FIRST_DEFAULTS.auto_update, true);
  assert.equal(CACHE_FIRST_DEFAULTS.update_poll_ms, 2 * 60 * 1000);
  assert.equal(M.UPDATE_POLL_FLOOR_MS, UPDATE_POLL_MIN_MS, 'web/update.js UPDATE_POLL_FLOOR_MS == lib/offline.mjs UPDATE_POLL_MIN_MS');
  const off = offlineSettings({ auto_update: false, update_poll_ms: 0 });
  assert.deepEqual([off.auto_update, off.update_poll_ms], [false, 0]);
  assert.throws(() => offlineSettings({ auto_update: 'yes' }), /offline\.auto_update/);
  for (const bad of [-1, 1.5, 'x', 500]) assert.throws(() => offlineSettings({ update_poll_ms: bad }), /offline\.update_poll_ms/);
});

test('wiring: the shell\'s own presses, touches and keys and the app\'s hard posts end the moment; Settings shows the node\'s build', () => {
  const wiring = BLOCK.slice(BLOCK.indexOf('// The launch or return moment'));
  assert.match(wiring, /for\(const t of \['pointerdown','touchstart','keydown'\]\) window\.addEventListener\(t,\(\)=>\{ updInput=true; \},\{capture:true,passive:true\}\);/);
  assert.match(wiring, /e\.data\.kind===SW_INPUT_KIND&&e\.data\.hard!==false&&fr&&e\.source===fr\.contentWindow\) updInput=true;/, 'the app in front only; a post with no `hard` counts (fail closed)');
  assert.match(wiring, /const updLaunch=updMoment\(updMomentId\);/);
  assert.match(SHELL, /<div id="ver-node" data-pa-lang-skip hidden /, 'the Settings line under #ver-lbl');
  assert.match(wiring, /\$\('#settings'\)\.addEventListener\('click',\(\)=>\{ showNodeBuild\(undefined\); PAUpdate\.check\(\); \}\);/, 'asked again at each open; never a reload (no moment)');
  assert.ok(SHELL.indexOf('/* ══ PA_UPDATE_BEGIN') < SHELL.indexOf("const SW_INPUT_KIND='pa-input'"), 'SW_INPUT_KIND is read at run time only (a message), after the whole script ran');
});

// F1 (docs/adr/0068, B1): the new shell in hand BEFORE leaving, then the last check, then the reload with nothing between.
test('F1: the shell not in hand within the limit → no reload, the line, no mark (why: slow); the poll never even asks for it', async () => {
  const slow = page({ ready: async () => false });
  assert.equal(await slow.u.check(at()), 'ready');
  assert.deepEqual([slow.log.reloads, slow.log.ready, slow.log.marks, slow.u.last()], [0, 1, [], 'slow']);
  const poll = page(); assert.equal(await poll.u.check(), 'ready');
  assert.equal(poll.log.prepared, 0, 'no moment: no shell is fetched for a reload that cannot happen');
  const busy = page({ app: { busy: true } }); assert.equal(await busy.u.check(at()), 'ready');
  assert.equal(busy.log.prepared, 0, 'busy at the first check: nothing fetched');
});

test('F1: the last check runs AFTER the shell is in hand: a tap, a busy app or a draft during the wait stops the reload', async () => {
  for (const what of ['input', 'busy', 'shell', 'hidden']) {
    let input = false, moment = true, shellDraft = false, release, reply = null;
    const app = { busy: false }, gate = new Promise((r) => { release = r; }), p = page();
    const u = M.makeUpdate({ loaded: () => OLD, heldPages: () => false, shellBusy: () => shellDraft, frameWin: () => ({ postMessage: () => Promise.resolve().then(() => reply && reply({ kind: 'pa-busy', busy: app.busy })) }),
      onReply: (fn) => { reply = fn; return () => { reply = null; }; }, fetchJson: async () => ({ version: NEW }), reload: () => { p.log.reloads++; }, markReady: () => { p.log.ready++; },
      setTimeout: () => 0, clearTimeout: () => {}, auto: () => true, reloadedTo: () => null, markReloaded: () => true, node: () => {}, prepare: () => gate });
    const c = u.check({ moment: () => ({ moment, input }) });
    for (let i = 0; i < 6; i++) await Promise.resolve();
    if (what === 'input') input = true; else if (what === 'busy') app.busy = true; else if (what === 'shell') shellDraft = true; else moment = false;
    release(true);
    assert.equal(await c, 'ready', what);
    assert.deepEqual([p.log.reloads, u.last()], [0, { input: 'input', busy: 'busy', shell: 'busy', hidden: 'moment' }[what]], `${what} during the shell wait: no reload`);
  }
});

test('F1: from the last moment read to the reload nothing waits: prepare, then the app asked, then moment, mark and reload in one go', async () => {
  const seq = []; let reply = null;
  const u = M.makeUpdate({ loaded: () => OLD, heldPages: () => false, shellBusy: () => false, onReply: (fn) => { reply = fn; return () => { reply = null; }; },
    frameWin: () => ({ postMessage: () => { seq.push('ask'); Promise.resolve().then(() => reply({ kind: 'pa-busy', busy: false })); } }),
    fetchJson: async () => ({ version: NEW }), markReady: () => seq.push('line'), setTimeout: () => 0, clearTimeout: () => {}, auto: () => true, reloadedTo: () => null,
    markReloaded: () => { seq.push('mark'); return true; }, reload: (o) => { seq.push(o && o.auto ? 'reload-auto' : 'reload'); }, node: () => {},
    prepare: async () => { seq.push('prepare'); return true; } });
  assert.equal(await u.check({ moment: () => { seq.push('moment'); return { moment: true, input: false }; } }), 'reloaded');
  assert.deepEqual(seq, ['moment', 'ask', 'moment', 'prepare', 'ask', 'moment', 'mark', 'reload-auto']);
  assert.match(CORE, /if\(last==='reload'\) last=why\(d\.shellBusy\(\)\|\|await appBusy\(\)\|\|d\.shellBusy\(\)\);\n    if\(last==='reload'\)\{ if\(d\.markReloaded\(j\.version\)&&d\.reload\(\{auto:true\}\)!==false\) return 'reloaded';/, 'pinned: the last check, then the mark and the reload, no await between');
});
