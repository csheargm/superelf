// 定时器上限 · A browser timer holds at most 2^31-1 ms; a longer one fires at once (nightly review 2026-12-20: a huge
// offline.update_poll_ms made the update poll run in a tight loop). web/cache-first.js, the one reader of the settings,
// uses a larger value as the most a timer can wait. Proven with the real timer below, not only by the number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { offlineSettings } from '../lib/offline.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'cache-first.js'), 'utf8');
const CORE = SRC.slice(0, SRC.indexOf('const PACacheFirst=makeCacheFirst('));
// eslint-disable-next-line no-new-func
const M = new Function(`${CORE}\nreturn { makeCacheFirst, CF_REMEMBER_KEY, CF_TIMER_MAX_MS, CF_FRESH_ACK_MS };`)();
const TIMER_MAX = 2 ** 31 - 1;
const MS_KEYS = ['shell_timeout_ms', 'read_timeout_ms', 'update_poll_ms', 'update_ready_ms', 'update_commit_ms'];
function unit(remembered = null) {
  const asked = [];
  const cf = M.makeCacheFirst({ recall: (k) => (k === M.CF_REMEMBER_KEY ? remembered : null), remember: () => {}, post: () => {},
    ask: async (m, ms) => { asked.push({ m, ms }); return { kind: m.kind, ready: true }; }, standalone: () => false, storage: null, session: null,
    setTimeout: () => 0, clearTimeout: () => {} });
  return { cf, asked };
}
// Does the runtime's own timer wait for ms, or fire at once? (Node warns and uses 1 ms past the limit; a browser wraps.)
const firesAtOnce = (ms) => new Promise((resolve) => {
  const warn = process.emitWarning; process.emitWarning = () => {};
  const t = setTimeout(() => { clearTimeout(late); resolve(true); }, ms);
  process.emitWarning = warn;
  const late = setTimeout(() => { clearTimeout(t); resolve(false); }, 200);
});

test('a setting past the timer limit, from the node or from the remembered copy, is used as the most a timer can wait', async () => {
  const huge = Object.fromEntries(MS_KEYS.map((k) => [k, TIMER_MAX + 1]));
  assert.equal(offlineSettings({ update_poll_ms: TIMER_MAX + 1 }).update_poll_ms, TIMER_MAX + 1, 'precondition: the node\'s config still hands such a value out');
  assert.equal(await firesAtOnce(TIMER_MAX + 1), true, 'precondition: a timer past the limit fires at once');
  const fromNode = unit(); fromNode.cf.take(huge);
  for (const u of [fromNode, unit(huge)]) {
    for (const k of MS_KEYS) assert.equal(u.cf.settings()[k], M.CF_TIMER_MAX_MS, k);
    assert.equal(u.cf.pollMs(), M.CF_TIMER_MAX_MS);
    await u.cf.prepare('http://node/', u.cf.readyMs(), 'b');
    assert.ok(u.asked[0].ms <= TIMER_MAX, 'prepare\'s own wait (ready limit + the ack time) fits a timer too');
  }
  assert.ok(M.CF_TIMER_MAX_MS + M.CF_FRESH_ACK_MS <= TIMER_MAX);
  assert.equal(await firesAtOnce(fromNode.cf.pollMs()), false, 'the poll timer waits');
  assert.equal(await firesAtOnce(fromNode.cf.commitMs()), false, 'the commit timer waits');
});

test('a setting within the limit is passed through unchanged; 0 stays the switch off', () => {
  const u = unit(); u.cf.take({ update_poll_ms: 120000, update_ready_ms: 5000, update_commit_ms: 0, read_timeout_ms: M.CF_TIMER_MAX_MS });
  assert.deepEqual([u.cf.pollMs(), u.cf.readyMs(), u.cf.commitMs(), u.cf.settings().read_timeout_ms], [120000, 5000, 0, M.CF_TIMER_MAX_MS]);
});
