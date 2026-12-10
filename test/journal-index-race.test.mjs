// Scan (2026-12-09, "no entry" on a new Journal): every Journal copy that re-reads its index from disk must keep
// in-memory changes not yet written (INDEX_RACE_GUARD) instead of replacing S.entries with the stale disk copy.
// A heuristic text scan with known limits: it finds `S.entries=r.data.entries` and checks the guard sits before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPIES = ['shared-apps/notes/index.html', 'workspace/apps/notes/index.html', 'workspace.example/apps/notes/index.html'];
const READ_REPLACE = /S\.entries\s*=\s*r\.data\.entries/g;

test('every Journal index re-read is guarded against unsaved in-memory changes', () => {
  let seen = 0;
  for (const rel of COPIES) {
    const f = path.join(ROOT, rel); if (!fs.existsSync(f)) continue;
    const src = fs.readFileSync(f, 'utf8'); seen++;
    assert.match(src, /INDEX_RACE_GUARD/, `${rel}: the guard is present`);
    for (const m of src.matchAll(READ_REPLACE)) {
      const before = src.slice(Math.max(0, m.index - 400), m.index);
      assert.match(before, /if\(gen!==S\.iGen\|\|indexUnsaved\(\)\) return;/, `${rel}: disk copy replaces S.entries only when nothing changed during the read`);
    }
  }
  assert.ok(seen >= 2, 'the scan read the Journal copies (not a vacuous pass)');
});

test('no other app or component replaces a list from a disk re-read without the guard', () => {
  const hits = [];
  for (const dir of ['shared-apps', 'workspace', 'workspace.example', 'web']) {
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name); if (n.isDirectory()) { if (n.name !== 'data' && n.name !== 'node_modules') walk(p); }
      else if (/\.(html|js|mjs)$/.test(n.name)) { const s = fs.readFileSync(p, 'utf8'); if (READ_REPLACE.test(s) && !/INDEX_RACE_GUARD/.test(s)) hits.push(path.relative(ROOT, p)); READ_REPLACE.lastIndex = 0; } } };
    walk(path.join(ROOT, dir));
  }
  assert.deepEqual(hits, []);
});
