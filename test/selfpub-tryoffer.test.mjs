// The chat row's offer (lib/selfpub/routes.mjs tryOffer, R13 + GPT review of the Try-it-for-unverified change):
// Try it only for the very tree the checks saw (the try route refuses any other), and a git failure is no 500.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, tgit } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { tryOffer } from '../lib/selfpub/routes.mjs';
import { treeHash } from '../lib/selfpub/checkout.mjs';

const BRANCH = 'self/20261128-offer1';
let fx, sroot, repo;
const change = (over) => ({ id: 'offer1', who: 'owner', state: 'unverified', branch: BRANCH, verifiedHash: treeHash(repo), verify: { ready: false, tests: { ok: false, ci: true }, render: { ok: true }, claims: { note: 'claims note' } }, ...over });

before(() => {
  fx = selfpubFixture(); sroot = fx.root; repo = path.join(sroot, 'repo');
  fs.mkdirSync(sroot, { recursive: true }); tgit(sroot, 'clone', '-q', fx.bare, repo); tgit(repo, 'checkout', '-qb', BRANCH);
  fs.appendFileSync(path.join(repo, 'web', 'home.css'), '\n/* offer */\n');
});
after(() => { if (fx) rmTemp(fx.d); });

test('an unverified web change on the checkout, as checked: Try it, with its outstanding issues', () => {
  const o = tryOffer(sroot, change());
  assert.ok(o, 'offered'); assert.deepEqual(o.issues, ['claims note', 'CI 会测试 · CI will test this']);
});

test('the tree moved since its checks: no Try it (the try route would refuse the snapshot)', () => {
  const c = change();
  fs.appendFileSync(path.join(repo, 'web', 'home.css'), '/* later write */\n');
  try { assert.equal(tryOffer(sroot, c), null); }
  finally { fs.writeFileSync(path.join(repo, 'web', 'home.css'), fs.readFileSync(path.join(repo, 'web', 'home.css'), 'utf8').replace('/* later write */\n', '')); }
  assert.ok(tryOffer(sroot, c), 'back as checked: offered again');
});

test('another change on the checkout, not waiting, or no hash: nothing to offer', () => {
  assert.equal(tryOffer(sroot, change({ branch: 'self/other' })), null);
  assert.equal(tryOffer(sroot, change({ state: 'discarded' })), null);
  assert.equal(tryOffer(sroot, change({ verifiedHash: '' })), null);
});

test('a git failure answers null, never a throw out of the status GET', () => {
  const c = change(), head = path.join(repo, '.git', 'HEAD'), keep = fs.readFileSync(head, 'utf8');
  fs.writeFileSync(head, 'garbage\n');
  try { assert.equal(tryOffer(sroot, c), null); }
  finally { fs.writeFileSync(head, keep); }
});
