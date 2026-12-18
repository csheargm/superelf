// 所见即所移 · The order the user SEES when they press ▲/▼ is the order the move applies to (web/app-order.js shownOrder).
// Review of fix/home-top-order ee10488c, tried in Chromium and WebKit: stored order [redflags, school, technews, bible,
// tasks, notes] and a freshly created, never-opened app 'fresh' shown first in the drawer; Move up on redflags sent
// [redflags, fresh], the node appended the missing 'fresh' at the END and put redflags before it, so redflags landed at the
// bottom and stayed there after a reload. The shell ranked a fresh app first, the node appended every missing app last.
// Here the shell's own sortBySavedOrder and moveApp step (the shell AS SERVED, its inlined shownOrder) and the node's
// appOrderChange + nextAppOrder run on the same inputs; the drawer after the press, the drawer after a reload and the
// node's stored order must agree, and the pressed app moves by exactly one place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readShell } from '../lib/shellhtml.mjs';
import { appOrderChange, nextAppOrder, applyOpened, APP_FRESH_MAX } from '../lib/app-order.mjs';
import { seeded } from './helpers-seeded.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL = readShell(ROOT);
function extractFn(src, name, deps = {}) {
  const m = src.match(new RegExp(`function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n\\}`));
  assert.ok(m, `${name} must stay a named top-level function in the shell`);
  const keys = Object.keys(deps);
  return new Function(...keys, `${m[0]}; return ${name};`)(...keys.map((k) => deps[k]));
}
const shellShownOrder = extractFn(SHELL, 'shownOrder');   // the copy the shell inlines, not the node's
// The drawer as the shell renders it: own apps (listing order), ME.appOrder with this device's kept opens, the fresh set.
function drawer(own, saved, fresh) {
  const sort = extractFn(SHELL, 'sortBySavedOrder', { savedAppOrder: () => saved, shownOrder: shellShownOrder });
  return sort(own.map((name) => ({ name })), fresh).map((a) => a.name);
}
// moveApp's step on the drawer rows (web/index.html): the fresh apps in shown order, the swap, [upper, lower].
function press(names, slug, dir, fresh) {
  const l = [...names], i = l.indexOf(slug), j = i + dir;
  const f = l.filter((n) => fresh.has(n));
  [l[i], l[j]] = [l[j], l[i]];
  return { list: l, body: { appOpened: [], appMove: [l[Math.min(i, j)], l[Math.max(i, j)]], ...(f.length ? { appFresh: f } : {}) } };
}
// The node: PUT /api/profile's two steps (web.mjs), on its stored order.
function nodePut(stored, body, own) {
  const ch = appOrderChange(body);
  assert.ok(ch && !ch.error, `the node accepts ${JSON.stringify(body)}`);
  return nextAppOrder(stored, ch, own).order;
}
// One press checked end to end; returns the node's new order.
function check(own, stored, fresh, slug, dir, opened = []) {
  const saved = applyOpened(stored, opened);   // the tab's order(): ME.appOrder with the kept opens on top
  const before = drawer(own, saved, fresh);
  const { list, body } = press(before, slug, dir, fresh);
  body.appOpened = opened;   // moved() sends the kept opens with the move
  const node = nodePut(stored, body, own);
  const label = JSON.stringify({ own, stored, fresh: [...fresh], opened, slug, dir });
  assert.deepEqual(list.filter((s) => node.includes(s)), node, `drawer after the press = the node's order (${label})`);
  assert.deepEqual(drawer(own, node, fresh), list, `drawer after a reload = drawer after the press (${label})`);
  const i = before.indexOf(slug);
  assert.equal(list.indexOf(slug), i + dir, `the pressed app moved exactly one place (${label})`);
  assert.deepEqual(list.filter((s) => s !== slug), before.filter((s) => s !== slug), `no other app changed place (${label})`);
  assert.equal(new Set(node).size, node.length, 'stored order: unique');
  assert.ok(node.every((s) => own.includes(s)) && node.length <= own.length, 'stored order: own apps only, never longer');
  return node;
}

const STORED = ['redflags', 'school', 'technews', 'bible', 'tasks', 'notes'];
const OWN = ['bible', 'fresh', 'notes', 'redflags', 'school', 'tasks', 'technews'];   // the node's listing order

test('the reviewer\'s flow: fresh app first, Move up on redflags puts redflags first, not last', () => {
  const fresh = new Set(['fresh']);
  assert.deepEqual(drawer(OWN, STORED, fresh), ['fresh', ...STORED], 'the drawer before the press');
  const node = check(OWN, STORED, fresh, 'redflags', -1);
  assert.deepEqual(node, ['redflags', 'fresh', 'school', 'technews', 'bible', 'tasks', 'notes']);
});

test('the same press without appFresh (an older shell) is the bug: the node puts redflags at the bottom', () => {
  // No vacuous pass: the field is what fixes it.
  const ch = appOrderChange({ appOpened: [], appMove: ['redflags', 'fresh'] });
  assert.deepEqual(nextAppOrder(STORED, ch, OWN).order.slice(-2), ['redflags', 'fresh']);
});

test('fresh app moved down, then a reload: it stays where it was moved', () => {
  const fresh = new Set(['fresh']);
  const node = check(OWN, STORED, fresh, 'fresh', 1);
  assert.deepEqual(node.slice(0, 2), ['redflags', 'fresh']);
  assert.deepEqual(drawer(OWN, node, fresh).slice(0, 2), ['redflags', 'fresh'], 'still new on this device, but ordered now');
});

test('a never-ordered old app at the bottom moves up past an ordered one on both sides', () => {
  const own = ['aa', 'bible', 'notes', 'zz'];
  const node = check(own, ['notes', 'bible'], new Set(), 'aa', -1);
  assert.deepEqual(node, ['notes', 'aa', 'bible', 'zz']);
});

test('appFresh is checked: not slugs or too long answers 400; alone it changes nothing', () => {
  assert.equal(appOrderChange({ appFresh: 'x' }).code, 'app_fresh_not_slugs');
  assert.equal(appOrderChange({ appFresh: ['ok', 7] }).code, 'app_fresh_not_slugs');
  assert.equal(appOrderChange({ appFresh: Array.from({ length: APP_FRESH_MAX + 1 }, (_, i) => `f${i}`) }).code, 'app_fresh_too_long');
  const ch = appOrderChange({ appFresh: ['fresh'] });
  assert.deepEqual(nextAppOrder(STORED, ch, OWN), { order: STORED, changed: false });
  const foreign = appOrderChange({ appMove: ['tasks', 'notes'], appFresh: ['someoneelses', 'notes'] });
  const o = nextAppOrder(STORED, foreign, OWN).order;
  assert.ok(!o.includes('someoneelses') && o.indexOf('notes') > 0, 'a foreign slug is dropped; an ordered app is not pulled to the head');
});

// Property: random own apps, each fresh / never-ordered / ordered (some fresh ones already ordered, some junk on the
// stored list, some kept opens), then a run of random legal presses with a reload between them. Seeded, so a failure repeats.
test('600 random arrangements and presses: drawer, reload and node agree; one place per press', () => {
  const rnd = seeded(20261218);
  const shuffle = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  let cases = 0, freshPresses = 0, mixed = 0;
  for (let k = 0; k < 600; k++) {
    const n = 2 + rnd(8), own = shuffle(Array.from({ length: n }, (_, i) => `app${i}`));
    const kind = own.map(() => rnd(4));   // 0 fresh, 1 never-ordered old, 2 ordered, 3 fresh and ordered (opened elsewhere)
    let stored = shuffle(own.filter((_, i) => kind[i] >= 2));
    if (rnd(4) === 0) stored.splice(rnd(stored.length + 1), 0, rnd(2) ? 'gone' : stored[0] || 'gone');   // a deleted app, a repeat
    const fresh = new Set(own.filter((_, i) => kind[i] === 0 || kind[i] === 3));
    if (kind.includes(0) && kind.includes(1) && kind.includes(2)) mixed++;
    let opened = rnd(3) === 0 ? [own[rnd(n)]] : [];
    for (let p = 0, presses = 1 + rnd(4); p < presses; p++) {
      const shown = drawer(own, applyOpened(stored, opened), fresh);
      const i = rnd(n), dir = i === 0 ? 1 : i === n - 1 ? -1 : (rnd(2) ? 1 : -1);
      if (fresh.has(shown[i]) || fresh.has(shown[i + dir])) freshPresses++;
      stored = check(own, stored, fresh, shown[i], dir, opened);
      opened = []; cases++;
    }
  }
  assert.ok(cases >= 500, `${cases} presses checked`);
  assert.ok(freshPresses >= 100, `${freshPresses} presses involved a fresh app (no vacuous pass)`);
  assert.ok(mixed >= 100, `${mixed} arrangements hold fresh, never-ordered and ordered apps at once`);
});
