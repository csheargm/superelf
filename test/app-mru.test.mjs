// Most-recently-opened app ordering for the My Apps shelf.
//
// The shelf reuses ME.appOrder — the SAME server-side array the ▲/▼ menu writes — rather
// than adding a second ordering system (R3). Opening one of your own apps moves its slug to
// the head; the family shelf is excluded because appOrder describes own apps only.
//
// mruOrder and sortBySavedOrder are pure and are executed here for real (no DOM); the
// wiring that cannot be run headless (openApp's guard, the redundant-PUT skip) is asserted
// against the committed source, the same way test/actions-ui.test.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readShell } from '../lib/shellhtml.mjs';   // the shell AS SERVED — settings parts inlined
import { mruOrder, applyOpened, shownOrder, makeAppOpened, APP_OPENED_KEY, APP_OPENED_MAX } from '../lib/app-order.mjs';   // web/app-order.js, the same file the shell inlines

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8'); // throws if moved — never pass vacuously (R14)

function extractFn(src, name, deps = {}) {
  const m = src.match(new RegExp(`(async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`));
  assert.ok(m, `${name} must stay a named top-level function — the harness runs it without a DOM`);
  const keys = Object.keys(deps);
  return new Function(...keys, `${m[0]}; return ${name};`)(...keys.map((k) => deps[k]));
}

const SHELL = readShell(ROOT);
const sortFor = (order) => extractFn(SHELL, 'sortBySavedOrder', { savedAppOrder: () => order, shownOrder });   // shownOrder: web/app-order.js, the node's rule too
const APPS = ['bible', 'journal', 'longevity', 'diabetes'].map((n) => ({ name: n }));

test('mruOrder puts the opened app first', () => {
  assert.deepEqual(mruOrder('diabetes', ['bible', 'journal', 'longevity', 'diabetes']),
    ['diabetes', 'bible', 'journal', 'longevity']);
});

test('mruOrder keeps the other apps in their existing relative order', () => {
  assert.deepEqual(mruOrder('longevity', ['bible', 'journal', 'longevity', 'diabetes']),
    ['longevity', 'bible', 'journal', 'diabetes']);
});

test('mruOrder never duplicates a slug, however many times it is opened', () => {
  let o = ['bible', 'journal'];
  for (let i = 0; i < 5; i++) o = mruOrder('journal', o);
  assert.deepEqual(o, ['journal', 'bible']);
  assert.equal(new Set(o).size, o.length);
});

test('mruOrder handles a first-ever open (no saved order yet)', () => {
  assert.deepEqual(mruOrder('bible', undefined), ['bible']);
  assert.deepEqual(mruOrder('bible', []), ['bible']);
  assert.deepEqual(mruOrder('bible', null), ['bible']);
});

test('an app absent from the saved order is still promoted to the top', () => {
  // A newly created app has no entry in appOrder; opening it must still float it up.
  assert.deepEqual(mruOrder('timer', ['bible', 'journal']), ['timer', 'bible', 'journal']);
});

// ---- the actual user flow: open an app, then look at the shelf (R6) ----

test('USER FLOW: opening Diabetes renders it at the top of My Apps', () => {
  const after = mruOrder('diabetes', []);           // shelf had no saved order (the screenshot's state)
  const rendered = sortFor(after)(APPS).map((a) => a.name);
  assert.equal(rendered[0], 'diabetes');
  assert.deepEqual(rendered, ['diabetes', 'bible', 'journal', 'longevity']);
});

test('USER FLOW: the three most recent apps end up on top, newest first', () => {
  let order = [];
  for (const opened of ['longevity', 'bible', 'diabetes']) order = mruOrder(opened, order);
  const rendered = sortFor(order)(APPS).map((a) => a.name);
  assert.deepEqual(rendered.slice(0, 3), ['diabetes', 'bible', 'longevity']);
  assert.equal(rendered[3], 'journal', 'the never-opened app falls to the bottom');
});

test('USER FLOW: a deleted app lingering in appOrder does not displace a real one', () => {
  const rendered = sortFor(['ghost-app', 'diabetes'])(APPS).map((a) => a.name);
  assert.equal(rendered[0], 'diabetes');
});

// ---- wiring that cannot run headless ----

test('openApp promotes only your OWN apps, never a family-shelf app', () => {
  assert.match(SHELL, /function openApp\(uid,slug,title\)\{ if\(uid===UID\) promoteApp\(slug\);/,
    'openApp must guard promotion on uid===UID — appOrder describes own apps only');
});

test('promoteApp hands the open to PAAppOpened and re-renders only when the order changes', () => {
  const src = SHELL.match(/function promoteApp\([\s\S]*?\n\}/)[0];
  assert.match(src, /PAAppOpened\.opened\(name\)/, 'every open goes to the node as an open, not as this tab\'s whole list');
  assert.match(src, /if\(!top\) loadApps\(\)/, 'reopening the top app must not re-render');
  assert.doesNotMatch(src, /saveAppOrder|ME\.appOrder=/, 'an open never PUTs this tab\'s whole (maybe stale) list');
  assert.match(SHELL, /PROFILE_READY\.then\(\(\)=>PAAppOpened\.send\(\)\)/, 'an unconfirmed open is sent again at boot (R5)');
  assert.match(SHELL, /PAHome\.render\(\{own,shelf,uid:UID,esc,mru:savedAppOrder\(\)\}\)/, 'the home ranks by the ONE order (R3)');
});

test('MRU reuses the ▲/▼ ordering, it does not introduce a second one (R3)', () => {
  // Opens and ▲/▼ moves go as ops the node applies to ITS list (web/app-order.js); no shell code PUTs a whole appOrder.
  assert.equal((SHELL.match(/appOrder:/g) || []).length, 0, 'the shell never writes this tab\'s whole (maybe stale) list');
  const move = SHELL.match(/function moveApp\([\s\S]*?\n\}/)[0];
  assert.match(move, /PAAppOpened\.moved\(names\[Math\.min\(i,j\)\],names\[Math\.max\(i,j\)\],names,fresh\)/, 'a move is sent as a move, with the apps shown as new');
  assert.ok(!/localStorage\.[gs]etItem\(['"][^'"]*(?:mru|recent)/i.test(SHELL),
    'recency must live in the profile so it follows the account across devices, not in localStorage');
});

// ---- the open kept until the node confirms (web/app-order.js makeAppOpened, executed with fakes) ----

function fakeDeps({ fail = false, node = ['redflags', 'school', 'technews', 'notes'] } = {}) {
  const store = new Map(), calls = [];
  const d = { me: { appOrder: ['redflags', 'school', 'technews', 'notes'] }, renders: 0, fail, node: [...node], calls };
  Object.assign(d, {
    uid: () => 'owner', recall: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), remember: (k, v) => store.set(k, JSON.stringify(v)),
    order: () => d.me.appOrder, setOrder: (l) => { d.me.appOrder = l; }, render: () => { d.renders++; },
    // The node's rules (web.mjs PUT /api/profile): strings only, the last APP_OPENED_MAX, laid over ITS list.
    put: async (body, signal) => { calls.push(body); assert.ok(signal instanceof AbortSignal, 'every PUT has a time limit (R19)');
      if (d.fail) return { ok: false, status: 500, json: async () => ({}) };
      d.node = applyOpened(d.node, body.appOpened.filter((s) => typeof s === 'string').slice(-APP_OPENED_MAX));
      return { ok: true, json: async () => ({ ok: true, appOrder: d.node }) }; },
  });
  return d;
}

test('an open is shown first at once, sent as an open, and cleared once the node confirms', async () => {
  const d = fakeDeps(), o = makeAppOpened(d);
  const p = o.opened('notes');
  assert.equal(o.order()[0], 'notes', 'first before the node answered');
  assert.equal(await p, true);
  assert.deepEqual(d.calls, [{ appOpened: ['notes'] }]);
  assert.deepEqual(o.pending(), [], 'confirmed: nothing kept');
  assert.deepEqual(d.me.appOrder, ['notes', 'redflags', 'school', 'technews'], 'the node\'s answer is the order');
});

test('a failed PUT keeps the open first on this device, and the next send delivers it (R5)', async () => {
  const d = fakeDeps({ fail: true }), o = makeAppOpened(d);
  assert.equal(await o.opened('notes'), false);
  assert.deepEqual(o.pending(), ['notes'], 'kept on the device');
  d.me.appOrder = ['redflags', 'school', 'technews', 'notes'];   // a reload re-read the node's old order
  assert.equal(o.order()[0], 'notes', 'still first after the reload');
  d.fail = false; assert.equal(await o.send(), true, 'the boot sends it again');
  assert.equal(d.node[0], 'notes'); assert.deepEqual(o.pending(), []);
});

test('an open never sends this tab\'s list: another tab\'s newer opens on the node survive it', async () => {
  const d = fakeDeps({ node: ['notes', 'redflags', 'school', 'technews'] }), o = makeAppOpened(d);   // the node already has the Journal first
  await o.opened('school');   // this tab still holds the older order
  assert.deepEqual(d.node.slice(0, 2), ['school', 'notes'], 'the Journal opened elsewhere stays second, not pushed back');
});

test('an open before the profile arrived does not wipe the order', async () => {
  const d = fakeDeps(), o = makeAppOpened(d); d.me.appOrder = undefined;   // ME={} until loadProfile
  await o.opened('notes');
  assert.deepEqual(d.node, ['notes', 'redflags', 'school', 'technews'], 'the other apps keep their places on the node');
});

test('sending the same opens twice gives the same order (a retry is harmless)', () => {
  const once = applyOpened(['a', 'b', 'c', 'd'], ['c', 'b']);
  assert.deepEqual(once, ['b', 'c', 'a', 'd']);
  assert.deepEqual(applyOpened(once, ['c', 'b']), once);
  assert.equal(APP_OPENED_KEY, 'pa_app_opened');
});

test('a signed-out demo guest sends no order request and keeps no open (its home cards are fixed)', async () => {
  const d = fakeDeps(); d.guest = () => true; const o = makeAppOpened(d);
  assert.equal(await o.opened('notes'), false);
  assert.equal(await o.send(), false);
  assert.equal(await o.moved('notes', 'redflags', ['notes', 'redflags', 'school', 'technews'], []), false);
  assert.deepEqual(d.calls, [], 'no PUT at all');
  assert.deepEqual(o.pending(), [], 'nothing kept for a later resend');
  assert.deepEqual(d.me.appOrder, ['notes', 'redflags', 'school', 'technews'], 'a ▲/▼ still shows on this page');
  const m = fakeDeps(); m.guest = () => false; await makeAppOpened(m).opened('notes');
  assert.deepEqual(m.calls, [{ appOpened: ['notes'] }], 'CONTROL: a member\'s open is sent');
});
