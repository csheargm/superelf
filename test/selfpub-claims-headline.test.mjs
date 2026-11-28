// The 2026-11-28 skins redo (v5.40.0): a correct change was blocked because its reply said it did NOT touch
// lib/shellhtml.mjs, and the headline read "Checks failed" though only CI was still to run. Pins: a negated
// mention is no claim; only real failures say 未通过; the outstanding issues the Try it banner shows, one line each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimedNotChanged } from '../lib/selfpub/lane.mjs';
import { verifyHeadline, outstandingIssues, checksFailed, CI_PENDING } from '../lib/selfpub/verify.mjs';

const ch = (...p) => p.map((x) => ({ path: x, kind: 'write' }));
const SKINS = ch('web/skin.js', 'web/skin-home.css', 'web/shell-parts.json', 'web/index.html');

test('claims: the live reply\'s negated mention ("没碰 `lib/shellhtml.mjs`") is not a claim', () => {
  const live = '- 按数据方式在 `web/shell-parts.json` 加了两条（`/* PA_SKIN_HOME_CSS */`、`/* PA_SKINS_JS */`），标记写进了 `web/index.html`，没碰 `lib/shellhtml.mjs`。';
  assert.deepEqual(claimedNotChanged(live, SKINS), []);
});

test('claims: English and Chinese negations before or after the path excuse it; a plain mention still counts', () => {
  const cases = ['Registered in web/shell-parts.json, not lib/shellhtml.mjs.', 'Instead of lib/shellhtml.mjs I used web/shell-parts.json.',
    'I did not change lib/shellhtml.mjs.', 'lib/shellhtml.mjs is unchanged.', '`lib/shellhtml.mjs` 没改。', '不在 lib/shellhtml.mjs 里注册。',
    'web.mjs (untouched).', 'without touching web.mjs'];
  for (const r of cases) assert.deepEqual(claimedNotChanged(r, SKINS), [], r);
  assert.deepEqual(claimedNotChanged('I changed lib/shellhtml.mjs and web/skin.js.', SKINS), ['lib/shellhtml.mjs']);
  assert.deepEqual(claimedNotChanged('Not only web/skin.js but also lib/x.mjs.', SKINS), ['lib/x.mjs'], '"not only" is no negation');
  assert.deepEqual(claimedNotChanged('没碰 lib/a.mjs。另外改了 lib/a.mjs', SKINS), ['lib/a.mjs'], 'one plain mention is a claim even when another is negated');
  assert.deepEqual(claimedNotChanged('Changed web/skin.js, web/settings.js too.', SKINS), ['web/settings.js'], 'a clause break ends an earlier negation');
});

const v = (over) => ({ ready: false, tests: { ok: false, ci: true, pass: 0, tests: 0, failed: [], note: '' }, render: { ok: true, same: true, shots: [], note: '改动在截图里看不出 · Change not visible in screenshots' }, ...over });

test('headline: CI-pending + a claims mismatch is "not ready yet", never "Checks failed"; real failures still say 未通过', () => {
  const claimsOnly = v({ claims: { missing: ['lib/x.mjs'], note: 'claims note' } });
  assert.equal(checksFailed(claimsOnly), false);
  assert.match(verifyHeadline(claimsOnly, 4), /^还不能发布 · Not ready to publish yet — /);
  assert.doesNotMatch(verifyHeadline(claimsOnly, 4), /未通过|Checks failed/);
  assert.match(verifyHeadline(claimsOnly, 4), /CI 会测试 · CI will test this/);
  const testsFail = v({ tests: { ok: false, pass: 1, tests: 2, failed: ['x'], note: '' } });
  assert.match(verifyHeadline(testsFail, 1), /^未通过检查 · Checks failed/);
  assert.match(verifyHeadline(v({ render: { ok: false, shots: [], note: 'Render failed' } }), 1), /^未通过检查/);
  assert.match(verifyHeadline({ ...v({}), ready: true }, 1), /^可以发布/);
});

test('outstandingIssues: one line each for the banner; none for a ready change', () => {
  assert.deepEqual(outstandingIssues(v({ claims: { note: 'claims note' } })), ['claims note', CI_PENDING, '改动在截图里看不出 · Change not visible in screenshots']);
  assert.deepEqual(outstandingIssues({ ...v({}), ready: true }), []);
  assert.deepEqual(outstandingIssues(v({ tests: { ok: false, failed: ['a', 'b'], note: '' }, render: { ok: true, shots: [], note: '' } })), ['测试未通过 · Tests failed: a; b']);
  assert.ok(outstandingIssues(v({ claims: { note: 'x\ny' } }))[0] === 'x', 'one line');
  assert.deepEqual(outstandingIssues(null), []);
});
