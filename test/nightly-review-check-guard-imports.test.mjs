// 新模块的导入 · An added import of a module that is not on main runs new code before the existing tests
// (nightly 2026-12-02, lib/nightly-review/check-guard.mjs): refused; an import of a module already on main passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { advanceMain } from './helpers-selfpub.mjs';
import { POSIX_ONLY, GUARD, setup } from './helpers-nightly-autofix.mjs';

const GUARDED = 'test/public-privacy.test.mjs';

test('an added import of a new module is refused; one of a module on main is not', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const { repoDir } = await import('../lib/selfpub/checkout.mjs');
  const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
  const fx = setup(); advanceMain(fx, { 'test/helpers-old.mjs': 'export const x = 1;\n' });
  try {
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: async () => ({ reply: 'ok', toolCalls: [] }), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const w = (text) => fs.writeFileSync(path.join(repoDir(fx.root), GUARDED), text);
    const check = () => checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }]);
    const L = GUARD.trimEnd().split('\n');
    w(`${L[0]}\nimport './helpers-new.mjs';\n${L.slice(1).join('\n')}\n`);
    assert.match(check()[0], /an added import loads a module that is not on main \(\.\/helpers-new\.mjs\)/);
    w(`${GUARD}import './helpers-new.mjs';\n`);
    assert.match(check()[0], /not on main/);
    w(`${L[0]}\nimport './helpers-old.mjs';\n${L.slice(1).join('\n')}\n`);
    assert.deepEqual(check(), [], 'control: a module already on main');
  } finally { rmTemp(fx.d); }
});
