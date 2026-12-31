// Nightly review 2026-12-31: the storage check read any ", NAME='x'" as a constant. A call argument or a default
// parameter with the old file name then stood in for a constant that an edit had renamed, and the rename passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepsStorage } from '../lib/studio-page.mjs';

const page = (script) => '<!doctype html><html><body><script>' + script + '</script></body></html>';
const uses = ' const f=PAStore.file(FILE);';

test('a comma-prefixed assignment that is not part of a const declaration never hides a renamed file', () => {
  const before = page("const FILE='walks.json';" + uses);
  const decoys = [
    "function load(a, FILE='walks.json'){ return a; }",          // a default parameter
    "log(1, FILE='walks.json');",                                 // a call argument
    "let x; x=1, FILE='walks.json';",                             // a comma expression
    "const list=[1, FILE='walks.json'];",                         // inside an array of another declaration
    "const o=fn(a, FILE='walks.json'), n=2;",                     // inside a call of another declaration
    "const s='a, FILE=\\'walks.json\\';';",                         // inside a string
  ];
  for (const decoy of decoys) {
    const after = page("const FILE='other.json';" + uses + ' ' + decoy);
    assert.equal(keepsStorage(before, after), false, decoy);
    const kept = page("const FILE='walks.json';" + uses + ' ' + decoy);
    assert.equal(keepsStorage(before, kept), true, 'the same page with the file kept passes: ' + decoy);
  }
});

test('every name of one const declaration is still read, across lines and after other initializers', () => {
  const forms = [
    "const A='a', FILE='walks.json';",
    "const n=1,\n  FILE = 'walks.json';",
    "const o={a:[1,2],b:'x,y'}, t=`a,b`, FILE=\"walks.json\", z=fn(1,2);",
    "const {a,b}=opts; const FILE='walks.json';",
    "for (const k of keys) use(k); const FILE='walks.json'\n",
  ];
  for (const decl of forms) {
    const before = page(decl + uses);
    assert.equal(keepsStorage(before, before.replace('walks.json', 'other.json')), false, decl);
    assert.equal(keepsStorage(before, before.replace('const f=', 'const g=1, f=')), true, decl);
  }
});

test('a page with very many declarations is scanned in one pass', () => {
  const big = page("const FILE='walks.json';" + uses + 'const a=[' + '1,'.repeat(40000) + '];' + 'const b=1;'.repeat(20000));
  const start = Date.now();
  assert.equal(keepsStorage(big, big), true);
  // Generous for a slow CI machine. A scan that restarted from each declaration took minutes here.
  assert.ok(Date.now() - start < 5000);
});
