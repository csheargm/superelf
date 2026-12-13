// The weekly model review and the daily model check are OFF by default (owner, 2026-12-13): no
// schedule, so the scheduler never runs them; Run now still does. A config flag turns each back on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelReviewSetting, MODEL_REVIEW_DEFAULTS } from '../lib/model-review-config.mjs';
import { modelReviewJobs } from '../lib/model-review.mjs';
import { jobsTick } from '../lib/jobruns.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('model_review.enabled defaults to false and must be a boolean', () => {
  assert.equal(MODEL_REVIEW_DEFAULTS.enabled, false);
  assert.equal(modelReviewSetting({}).enabled, false);
  assert.equal(modelReviewSetting({ model_review: { enabled: true } }).enabled, true);
  assert.throws(() => modelReviewSetting({ model_review: { enabled: 'yes' } }), /enabled must be true or false/);
});

test('the review job has no schedule while off, and the real scheduler does not run it; on = scheduled', async () => {
  const cfg = {};
  const jobs = modelReviewJobs({ cfg, root: '/nonexistent', healthFile: () => '', ask: async () => ({}) });
  const review = jobs['model-review'];
  assert.equal(review.schedule, null); assert.equal(review.onDemand, true, 'still offered as Run now');
  const ran = [];
  const users = [{ id: 'o', role: 'owner', status: 'active', workspace: fs.mkdtempSync(path.join(os.tmpdir(), 'pa-off-')) }];
  const tick = (j) => jobsTick({ users, jobs: () => ({ 'model-review': { ...j, run: () => null } }), now: new Date(new Date().setHours(23, 0, 0, 0)), audit: () => {},
    runJobFor: async (u, job) => { ran.push(job.name); return {}; } });
  await tick(review);
  assert.deepEqual(ran, [], 'off: never scheduled');
  cfg.model_review = { enabled: true };
  assert.deepEqual(review.schedule, { time: '03:00' });
  await tick(review);
  assert.deepEqual(ran, ['model-review'], 'R14 control: the same tick runs it once enabled');
  rmTemp(users[0].workspace);
});

let port, root, web;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port });
  web = startWeb(root);
  await waitReady(port);
});
after(async () => { if (web) await stopWeb(web); if (root) rmTemp(root); });

test('e2e: on a default node both jobs show as on-demand with no next run', async () => {
  const rows = await (await api(port, '/api/jobs')).json();
  for (const name of ['model-check', 'model-review']) {
    const r = rows.find((x) => x.name === name);
    assert.ok(r, `${name} row is listed`);
    assert.equal(r.nextDue, null, `${name} has no next run`);
  }
  assert.ok(!fs.existsSync(path.join(root, 'model-review.json')), 'no review ran');
});
