// Smart Notebook: a PDF page's text reaches the AI only while the page still holds the picture it came with
// · PDF 页面文字只在该页仍有原图时才给 AI (docs/adr/0067; GPT review of v5.84.0).
// The scar: the sidecar nb/<id>.pdftext.json was keyed by page id alone, so after the user CLEARED a page (same id,
// pictures tombstoned) or cropped or replaced its picture (a new path), the AI was still sent the old PDF text.
// pdfTexts is run from the app file itself in a vm, over a stub of the broker's two reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SN = fs.readFileSync(path.join(ROOT, 'workspace.example/apps/smart-notebook/index.html'), 'utf8');
const SRC = SN.slice(SN.indexOf('async function pdfTexts('), SN.indexOf('async function loadCtx('));

function pdfTexts(pages, sidecar) {
  const files = { 'nb/n1.json': { pages }, 'nb/n1.pdftext.json': sidecar };
  const win = { JSON, Promise, String, Array, Object };
  win.PA = { req: async (k, o) => ({ ok: true, text: JSON.stringify(files[o.path]) }) };
  win.path = (id) => 'nb/' + id + '.json'; win.tpath = (id) => 'nb/' + id + '.pdftext.json';
  win.isPdf = (e) => !!(e && e.src && e.src.kind === 'pdf');
  vm.createContext(win); vm.runInContext(SRC, win);
  return win.pdfTexts('n1', { src: { kind: 'pdf' } });
}
const img = (p) => ({ id: 'i' + p, path: 'uploads/' + p + '.jpg', x: 0, y: 0, w: 1, h: 1 });

test('the import writes each page text WITH the picture it came from', () => {
  const i = SN.indexOf('function fromPdf('), body = SN.slice(i, SN.indexOf('\nfunction sheetEdit(', i));
  assert.match(body, /texts\[pg\.id\]=\{t:p\.text,img:p\.path\}/, 'the sidecar entry names its picture');
});

test('a page keeps its PDF text while its picture is there; a cleared, cropped or replaced page loses it', async () => {
  const side = { v: 2, pages: { a: { t: 'Alpha text', img: 'uploads/a.jpg' }, b: { t: 'Bravo text', img: 'uploads/b.jpg' },
    c: { t: 'Charlie text', img: 'uploads/c.jpg' }, d: { t: 'Delta text', img: 'uploads/d.jpg' } } };
  const got = await pdfTexts([
    { id: 'a', images: [img('a')] },                 // untouched
    { id: 'b', images: [] },                         // cleared: the same id, no picture
    { id: 'c', images: [img('c-cropped')] },         // cropped: a new path
    { id: 'd', images: [img('x'), img('d')] },       // a photo added beside the PDF picture
  ], side);
  assert.deepEqual(got, ['Alpha text', '', '', 'Delta text']);
});

test('a v1 sidecar (plain strings, written by v5.84.0) keeps its text only while the page holds a picture', async () => {
  const got = await pdfTexts([{ id: 'a', images: [img('a')] }, { id: 'b', images: [] }], { v: 1, pages: { a: 'Alpha text', b: 'Bravo text' } });
  assert.deepEqual(got, ['Alpha text', '']);
});
