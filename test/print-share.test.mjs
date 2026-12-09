// Print on a phone = a PDF to the Share sheet (web/print-share.js). The PDF writer is cut from the
// shell as served and run in Node; the xref offsets are checked against the bytes, as a PDF reader would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';

const BLOCK = between(SHELL, '/* ══ PA_PRINT_SHARE_BEGIN', 'PA_PRINT_SHARE_END ══ */');
assert.ok(BLOCK, 'the PA_PRINT_SHARE block is in the composed shell');
// eslint-disable-next-line no-new-func
const { pdfFromJpegs } = new Function(`${BLOCK.slice(0, BLOCK.indexOf('// The app\'s PNG pages'))}\nreturn { pdfFromJpegs };`)();

const bytesOf = (parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));

test('one page per image, each a JPEG XObject, with a correct xref table', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = bytesOf(pdfFromJpegs([{ w: 100, h: 120, bytes: jpeg }, { w: 100, h: 240, bytes: jpeg }]));
  const s = pdf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  assert.match(s, /\/Type \/Pages \/Count 2 \/Kids \[3 0 R 6 0 R\]/);
  assert.equal((s.match(/\/Filter \/DCTDecode/g) || []).length, 2);
  assert.match(s, /\/MediaBox \[0 0 595\.28 714\.34\]/, 'the page keeps the image aspect (no crop, no band)');
  // startxref points at "xref", and every entry points at its "n 0 obj".
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const rows = s.slice(start).split('\n').slice(3, 3 + 8);
  rows.forEach((r, i) => assert.equal(s.slice(Number(r.slice(0, 10)), Number(r.slice(0, 10)) + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  assert.ok(pdf.includes(Buffer.from(jpeg)), 'the JPEG bytes are embedded as they are');
});

test('wiring: the print branch tries the Share sheet first, and falls back to print on null', () => {
  const br = /\} else if\(m\.kind==='print'\)\{[\s\S]*?\n    \} else reply/.exec(SHELL)[0];
  assert.ok(br.indexOf('const shared=await printShare(pages,m.title); if(shared) return reply(shared);') < br.indexOf('try{ window.print(); }'));
  assert.match(BLOCK, /navigator\.maxTouchPoints>0/, 'desktop (no touch) keeps the print dialog');
  assert.ok(!/navigator\.(userAgent|platform)/.test(BLOCK), 'inferred from capability, never sniffed');
  assert.match(BLOCK, /askConfirm\([^\n]*'Ready · 已准备好',\n\s*\(\)=>\{ try\{ p=navigator\.share\(data\); \}/, 'the retry shares inside the tap');
  assert.match(BLOCK, /err\.name==='AbortError'\?PRINT_SHARE_CANCELLED/, 'closing the sheet is a cancel, not a failure');
});
