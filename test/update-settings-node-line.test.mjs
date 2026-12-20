// 设置里的节点版本一行 · Settings' "On the node" line (web/update.js). Opening Settings writes "Reading the node's build…"
// and asks for a check; when a check was already in flight and had already read the build (it waits up to 5 s on the new
// shell, prepare), the second check answered 'busy-checking' and said nothing, so the line stayed on "Reading…"
// (nightly review 2026-12-20). A refused check now says again what the check in flight has read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'update.js'), 'utf8');
// eslint-disable-next-line no-new-func
const { makeUpdate } = new Function(`${SRC.slice(0, SRC.indexOf('// Which app is open'))}\nreturn { makeUpdate };`)();
const OLD = '管家 · v5.0.0+3 · abc1234', NEW = 'v5.0.0+4 · def5678';
const AT = { moment: () => ({ moment: true, input: false }) };
const tick = async () => { for (let k = 0; k < 10; k++) await Promise.resolve(); };
// The page's line as web/update.js showNodeBuild keeps it: the last value it was given (undefined = "Reading…").
function page({ fetchJson, prepare }) {
  const p = { line: 'never set', reloads: 0 };
  p.u = makeUpdate({ loaded: () => OLD, fetchJson, prepare, heldPages: () => false, shellBusy: () => false, frameWin: () => null, onReply: () => () => {},
    reload: () => { p.reloads++; }, markReady: () => {}, setTimeout: () => 0, clearTimeout: () => {}, auto: () => true, reloadedTo: () => null, markReloaded: () => true,
    node: (v) => { p.line = v; } });
  p.openSettings = () => { p.line = undefined; return p.u.check(); };   // the #settings click: showNodeBuild(undefined); PAUpdate.check()
  return p;
}

test('Settings opened while a check waits on the new shell: the line shows the build that check read, not "Reading…"', async () => {
  let ready; const gate = new Promise((r) => { ready = r; });
  const p = page({ fetchJson: async () => ({ build: 'def5678', version: NEW }), prepare: () => gate });
  const launch = p.u.check(AT); await tick();
  assert.equal(p.line, NEW, 'precondition: the check in flight has read the build and waits on prepare');
  assert.equal(await p.openSettings(), 'busy-checking');
  assert.equal(p.line, NEW, 'the line is not left on "Reading…"');
  ready(true);
  assert.equal(await launch, 'reloaded');
});

test('the same with a build that could not be read, and with the read still out', async () => {
  let answer; const read = new Promise((r) => { answer = r; });
  const p = page({ fetchJson: () => read, prepare: async () => false });
  const poll = p.u.check(); await tick();
  assert.equal(await p.openSettings(), 'busy-checking');
  assert.equal(p.line, undefined, 'nothing read yet: "Reading…" stays until the check in flight answers');
  answer({ build: 'def5678', version: NEW });
  assert.equal(await poll, 'ready');
  assert.equal(p.line, NEW, 'the check in flight wrote the line');
  // A new check starts clean: what an earlier check read is not said for a later one that has read nothing yet.
  // The SAME instance (so the reset in check() is what is tested): its first check reads the build, its second cannot.
  let fail; const down = new Promise((_, rej) => { fail = rej; });
  let n = 0;
  const q = page({ fetchJson: () => (n++ ? down : Promise.resolve({ build: 'def5678', version: NEW })), prepare: async () => false });
  assert.equal(await q.u.check(), 'ready');
  assert.equal(q.line, NEW, 'precondition: the first check wrote the line');
  const second = q.u.check(); await tick();
  assert.equal(await q.openSettings(), 'busy-checking');
  assert.equal(q.line, undefined);
  fail(new Error('offline'));
  assert.equal(await second, 'error');
  assert.equal(q.line, null, 'unreadable: the line says so');
});
