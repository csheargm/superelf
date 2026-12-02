// 旧游标 · Nightly 2026-12-02: a timestamp-only cursor (saved before throughIds existed) must not resend
// the notice of a sign-up created at exactly that time (lib/demo-report.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeDemoUsers } from '../lib/demo.mjs';
import { makeDemoUsage } from '../lib/demo-usage.mjs';
import { makeDemoActivity } from '../lib/demo-activity.mjs';
import { makeDemoReport, REPORT_STATE_FILE } from '../lib/demo-report.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const MIN = 60_000, T0 = Date.UTC(2026, 10, 29, 9);

test('an old cursor without throughIds does not resend a notice already delivered', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-report-old-'));
  try {
    const cfg = { demo: { enabled: true, behind_cloudflare: true, admin_emails: ['o@example.org'], report: { enabled: true } } };
    const audit = () => {}, sent = [];
    const users = makeDemoUsers(root), usage = makeDemoUsage({ root, cfg, audit }), activity = makeDemoActivity({ root, cfg, audit });
    const id = 'sb-0000000000000001';
    users.ensure(id, T0 + MIN); users.profile(id, { email: 'a@example.org', name: 'Ann' }, T0 + MIN);
    fs.writeFileSync(path.join(root, REPORT_STATE_FILE), JSON.stringify({ through: T0 + MIN }));   // the old shape
    const rep = makeDemoReport({ cfg, root, users, usage, activity, mail: { sendEmail: async (m) => { sent.push(m); } }, audit });
    await rep.tick(T0 + 5 * MIN);
    assert.equal(sent.length, 0, 'already noticed at that time');
  } finally { rmTemp(root); }
});
