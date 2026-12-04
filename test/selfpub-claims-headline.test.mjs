// The 2026-11-28 skins redo (v5.40.0): a correct change was blocked because its reply said it did NOT touch
// lib/shellhtml.mjs, and the headline read "Checks failed" though only CI was still to run. Pins: a negated
// mention is no claim; only real failures say 未通过; the outstanding issues the Try it banner shows, one line each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimedNotChanged } from '../lib/selfpub/claims.mjs';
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

test('claims: only a negation bound to the path excuses it; one elsewhere in the sentence does not (R13, GPT review)', () => {
  const mustFlag = [['把未读数逻辑放进了 `lib/unread.mjs`', ['lib/unread.mjs']], ['修复了没有网络时 `web/net.js` 的报错', ['web/net.js']],
    ['Fixed the not-loading bug in web/x.js', ['web/x.js']], ['There is no flicker now because web/flick.js debounces', ['web/flick.js']],
    ['Not lib/shellhtml.mjs but web/shell-parts.json was edited', ['web/shell-parts.json']], ['`web/a.js` 没有再报错了', ['web/a.js']],
    ['No tests were run and I edited web/settings.js', ['web/settings.js']], ['I changed web/settings.js\n未运行测试', ['web/settings.js']],
    ['web/settings.js\nunchanged elsewhere', ['web/settings.js']]];
  for (const [r, want] of mustFlag) assert.deepEqual(claimedNotChanged(r, []), want, r);
  assert.deepEqual(claimedNotChanged('没碰 `lib/a.mjs`、`lib/b.mjs` 和 web.mjs。', []), [], 'a list continues its negation');
  assert.deepEqual(claimedNotChanged("I didn't touch lib/a.mjs or lib/b.mjs, and edited web/c.js.", []), ['web/c.js'], 'the list ends at a plain mention');
  assert.deepEqual(claimedNotChanged('Changed web/x.js, lib/a.mjs.', []), ['lib/a.mjs', 'web/x.js'], 'a list after a PLAIN mention is plain');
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
  const moved = { ok: true, same: false, changedDuring: true, shots: [], note: '检查期间文件被改动 · Files changed during the checks' };
  assert.deepEqual(outstandingIssues(v({ tests: { ok: true, failed: [], note: '' }, render: moved })), [moved.note], 'files changed during the checks: the banner says why (R13)');
  assert.deepEqual(outstandingIssues(v({ tests: { ok: true, failed: [], note: '' }, render: { ok: true, shots: [], note: '没有页面改动 · No page changed' } })), [], 'an info note is no issue');
});
