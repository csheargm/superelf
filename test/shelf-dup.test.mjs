// ONE CARD PER APP（同一个应用只出现一次）· owner 2026-12-18 "Hide duplicate": the owner's Home showed the Journal twice, their
// own and the Family shelf's copy of it, and opening the shelf copy did not move the own Journal up.
// THE RULE (web/app-order.js shelfShown): a shelf or family entry whose slug is one of the member's own apps is not listed.
// The same slug is the same app: an app keeps its data in the VIEWER's data/<slug>/ (the broker's appData in web/index.html),
// so both cards opened the same notes. The function runs here for real (lib/app-order.mjs evaluates the shell's file);
// the call sites are pinned against the source, so a second, divergent copy of the rule fails here (R3).
// The user flow in a real browser: test/shelf-dup-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shelfShown } from '../lib/app-order.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');   // throws if moved: never passes vacuously (R14)
const names = (l) => l.map((a) => `${a.uid}/${a.name || a.slug}`);

const SHELF = [
  { uid: 'shared', name: 'journal', title: 'Journal' },        // the owner's Journal, put on the curated shelf
  { uid: 'shared', name: 'bible', title: 'Bible' },
  { uid: 'kid', name: 'chores', title: 'Chores', fromFamily: true },
];

test('the owner who shared their own Journal sees it once, as their own', () => {
  assert.deepEqual(names(shelfShown(['journal', 'tasks'], SHELF)), ['shared/bible', 'kid/chores']);
});

test('a member who has their own Journal: the shelf Journal is the same app (same data folder) and is hidden', () => {
  assert.deepEqual(names(shelfShown(['journal'], SHELF)), ['shared/bible', 'kid/chores']);
});

test('a member without the app still sees every shelf entry, in the shelf order', () => {
  assert.deepEqual(names(shelfShown(['tasks'], SHELF)), ['shared/journal', 'shared/bible', 'kid/chores']);
  assert.deepEqual(names(shelfShown([], SHELF)), names(SHELF), 'no own apps: nothing hidden');
});

test('a family entry is judged by the same rule, by its slug field', () => {
  const fam = [{ uid: 'kid', slug: 'chores' }, { uid: 'kid', slug: 'journal' }];
  assert.deepEqual(names(shelfShown(['journal'], fam, 'slug')), ['kid/chores']);
});

test('every shelf entry the member owns gone: an empty list (Home then draws no Family shelf heading)', () => {
  assert.deepEqual(shelfShown(['journal', 'bible', 'chores'], SHELF), []);
});

test('bad input never throws and never invents an entry', () => {
  assert.deepEqual(shelfShown(null, null), []);
  assert.deepEqual(shelfShown(undefined, [null, { uid: 'shared', name: 'x' }]).length, 1);
});

// ── the ONE place: every surface that lists shelf apps reads the rule above ──
test('the shell builds its shelf list once, through shelfShown, for Home and the drawer alike', () => {
  const src = read('web/index.html');
  const body = src.slice(src.indexOf('async function loadApps(){'), src.indexOf('function closeAppMenu('));
  assert.match(body, /const shelf=shelfShown\(ownApps\.map\(a=>a\.name\),apps\.filter\(a=>a\.uid!==UID\)\);/);
  assert.match(body, /promotedInShelf=shelf\.filter/, 'the drawer\'s Family shelf rows come from that list');
  assert.match(body, /PAHome\.render\(\{own,shelf,/, 'Home is drawn from that list');
  assert.doesNotMatch(body, /✓ copied/, 'no row for an app the member already has, so no "copied" mark either');
});

test('the node\'s family list hides an own app by the same function, not a second copy of the rule', () => {
  const src = read('web.mjs');
  const route = src.slice(src.indexOf("p === '/api/apps')"), src.indexOf("p === '/api/apps/fork')"));
  assert.match(route, /shelfShown\(own\.map\(\(a\) => a\.name\), listFamilyApps\(\), 'slug'\)/);
  assert.doesNotMatch(route, /ownNames/, 'the old inline copy of the rule is gone');
});
