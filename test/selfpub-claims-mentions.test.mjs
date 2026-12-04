// The nightly auto-fix of 2026-12-02 and 2026-12-03 was blocked on every attempt: its reply MENTIONED files it did
// not claim to change ("package.json", an existing test it read) or named a changed file by its bare name
// ("check-guard.mjs" for lib/nightly-review/check-guard.mjs). Pins: a bare name or partial path matches a changed
// path at a "/" boundary; context mentions (read, ran, per, existing) are no claims; the reply's "Changed files:"
// list is its statement; a clear claim of a file that is not in the change still blocks (fail closed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimedNotChanged, changedFilesList, pathInChange, CHANGED_FILES_HEADER } from '../lib/selfpub/claims.mjs';
import { CORE_PROMPT } from '../lib/selfpub/lane.mjs';

const ch = (...p) => p.map((x) => ({ path: x, kind: 'write' }));
const NIGHTLY = ch('lib/nightly-review/check-guard.mjs', 'lib/nightly-review/prompt.mjs', 'test/nightly-review-fixes-1203.test.mjs');

test('claims: a bare name or partial path matches the end of a changed path at a "/" (live b297db9a56)', () => {
  assert.deepEqual(claimedNotChanged('Changed check-guard.mjs and prompt.mjs; added test/nightly-review-fixes-1203.test.mjs.', NIGHTLY), []);
  assert.deepEqual(claimedNotChanged('Edited nightly-review/prompt.mjs.', NIGHTLY), []);
  assert.deepEqual(claimedNotChanged('I changed guard.mjs.', NIGHTLY), ['guard.mjs'], 'only at a path-segment boundary');
  assert.deepEqual(claimedNotChanged('I changed web/prompt.mjs.', NIGHTLY), ['web/prompt.mjs'], 'a different folder is another file');
  assert.equal(pathInChange('check-guard.mjs', NIGHTLY), true);
  assert.equal(pathInChange('heck-guard.mjs', NIGHTLY), false);
});

test('claims: a context mention (read, ran, per, existing) is no claim (live 16b3f817ec, 1a1e670fe6, 2b1a8627f8)', () => {
  const ok = ['Tests: ran the affected tests per package.json.', 'I did not touch package.json.', 'Ran the test script from package.json.',
    'I read the existing test/nightly-review-check-guard.test.mjs and added test/nightly-review-fixes-1203.test.mjs.',
    '参考现有的 test/nightly-review-check-guard.test.mjs，新增了 test/nightly-review-fixes-1203.test.mjs。'];
  for (const r of ok) assert.deepEqual(claimedNotChanged(r, NIGHTLY), [], r);
});

test('claims: a clear claim of a file not in the change still blocks (fail closed)', () => {
  assert.deepEqual(claimedNotChanged('I updated package.json to add a script.', NIGHTLY), ['package.json']);
  assert.deepEqual(claimedNotChanged('Read check-guard.mjs, then edited test/nightly-review-check-guard.test.mjs.', NIGHTLY), ['test/nightly-review-check-guard.test.mjs']);
  assert.deepEqual(claimedNotChanged('The guard test test/nightly-review-check-guard.test.mjs covers it.', NIGHTLY), ['test/nightly-review-check-guard.test.mjs'], 'no list: a plain mention counts');
});

test('claims: the "Changed files:" list is the reply\'s statement; prose counts only when a change verb is bound to it', () => {
  const list = `${CHANGED_FILES_HEADER}\n- lib/nightly-review/check-guard.mjs\n- lib/nightly-review/prompt.mjs\n- test/nightly-review-fixes-1203.test.mjs`;
  const prose = 'The guard test test/nightly-review-check-guard.test.mjs covers the old path; package.json is as it was.';
  assert.deepEqual(changedFilesList(`${prose}\n\n${list}\n\nThanks.`), NIGHTLY.map((c) => c.path));
  assert.deepEqual(claimedNotChanged(`${prose}\n\n${list}`, NIGHTLY), []);
  assert.deepEqual(claimedNotChanged(`${prose}\n\n**Changed files:**\n- lib/nightly-review/prompt.mjs\n- package.json`, NIGHTLY), ['package.json'], 'a listed file the change lacks');
  assert.deepEqual(claimedNotChanged(`I also updated web/x.js.\n\n${list}`, NIGHTLY), ['web/x.js'], 'a prose claim outside the list');
  assert.equal(changedFilesList('No list here, web/x.js only.'), null);
  assert.deepEqual(claimedNotChanged('I read lib/x.mjs and updated lib/nightly-review/prompt.mjs.\n\nChanged files:\n- lib/nightly-review/prompt.mjs', NIGHTLY), [], 'a verb after the NEXT path is not this one\'s');
  assert.deepEqual(claimedNotChanged('lib/x.mjs now has the new guard.\n\nChanged files:\n- lib/nightly-review/prompt.mjs', NIGHTLY), [], 'with a list, a verb-less mention is context');
});

test('claims: no hole around the list: prose after it, a blank line under the header, a header with no list (R13 review)', () => {
  const only = ch('lib/a.mjs');
  const flag = [['Changed files:\n- lib/a.mjs\n\nI also rewrote lib/x.mjs.', ['lib/x.mjs']],
    ['Changed files:\n\n- lib/x.mjs', ['lib/x.mjs']], ['## Changed files:\n\n- `lib/x.mjs`', ['lib/x.mjs']],
    ['Files changed: see below\nI edited lib/x.mjs.', ['lib/x.mjs']], ['Files changed: see below\nlib/x.mjs has a guard.', ['lib/x.mjs']],
    ['I updated the existing handler in lib/x.mjs.', ['lib/x.mjs']], ['I edited the following file: lib/x.mjs.', ['lib/x.mjs']],
    ['Fixed the bug per the spec in lib/x.mjs.', ['lib/x.mjs']], ['Changed files:\n- lib/a.mjs\n\nNotes:\n- lib/x.mjs: new helper', ['lib/x.mjs']],
    ['Changed files:\n- lib/a.mjs\n\nAlso lib/x.mjs was updated to match.', ['lib/x.mjs']], ['lib/x.mjs is updated too.\n\nChanged files:\n- lib/a.mjs', ['lib/x.mjs']],
    ['lib/x.mjs 也改了。\n\nChanged files:\n- lib/a.mjs', ['lib/x.mjs']]];
  for (const [r, want] of flag) assert.deepEqual(claimedNotChanged(r, only), want, r);
});

test('claims: CORE_PROMPT asks for the list in the exact form the check reads', () => {
  assert.ok(CORE_PROMPT.includes(`"${CHANGED_FILES_HEADER}"`));
  assert.deepEqual(changedFilesList(`${CHANGED_FILES_HEADER}\n- web/a.js`), ['web/a.js']);
});
