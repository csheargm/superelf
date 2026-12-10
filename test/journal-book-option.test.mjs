// The curl and two-page spread start only when a Journal page passes PANote the `book:` option. Three Journal
// copies exist (shelf, owner, template) and v5.57.1 gave it to the shelf copy only, so the owner's iPad kept the
// flat slide. Every copy must carry it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPIES = ['shared-apps/notes/index.html', 'workspace/apps/notes/index.html', 'workspace.example/apps/notes/index.html'];
test('every Journal copy passes the book option to PANote', () => {
  for (const f of COPIES) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(s, /^\s*book:\{\s*entries:/m, `${f} passes book:{ entries, current, open }`);
  }
});
