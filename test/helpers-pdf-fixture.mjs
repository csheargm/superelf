// Small, generated PDFs for the PAPdf tests · 测试用的小 PDF（现场生成，无版权内容）
// No dependency: the objects are written by hand and the xref offsets counted. Each page carries Latin text in
// Helvetica (a standard font, NOT embedded: pdf.js uses a system font) and, when asked, one Chinese line in
// STSong-Light through the predefined UniGB-UCS2-H cMap (NOT embedded: that is what needs the shipped cMaps).
// All text is made up for the test.

import zlib from 'node:zlib';

const ucs2Hex = (s) => [...s].map((ch) => ch.codePointAt(0).toString(16).padStart(4, '0').toUpperCase()).join('');
const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);

// pages: [{ w, h, lines: ['Latin text', ...], zh: '中文', image: { w, h } }]; pad: bytes of comment added (to cross a size limit).
// image: one grey picture of w x h pixels (made up, compressed), drawn across the lower part of the page.
export function makePdf(pages, { pad = 0 } = {}) {
  const objs = [];   // 1-based object bodies
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null), pagesObj = add(null);
  const helv = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const desc = add('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>');
  const cid = add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor ${desc} 0 R /DW 1000 >>`);
  const zhFont = add(`<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [${cid} 0 R] >>`);
  const kids = [];
  for (const pg of pages) {
    const w = pg.w || 612, h = pg.h || 792;
    let y = h - 72, ops = '';
    for (const l of pg.lines || []) { ops += `BT /F1 18 Tf 72 ${y} Td (${esc(l)}) Tj ET\n`; y -= 28; }
    if (pg.zh) ops += `BT /F2 18 Tf 72 ${y} Td <${ucs2Hex(pg.zh)}> Tj ET\n`;
    ops += `0.2 0.4 0.8 rg 72 72 ${Math.max(10, w - 144)} 12 re f\n`;   // a coloured bar: the picture is not blank
    let xobj = '';
    if (pg.image) { const px = zlib.deflateSync(Buffer.alloc(pg.image.w * pg.image.h, 0x80)).toString('latin1');
      const im = add(`<< /Type /XObject /Subtype /Image /Width ${pg.image.w} /Height ${pg.image.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${px.length} /Filter /FlateDecode >>\nstream\n${px}\nendstream`);
      xobj = ` /XObject << /Im1 ${im} 0 R >>`; ops += `q ${w - 144} 0 0 ${Math.round(h / 3)} 72 100 cm /Im1 Do Q\n`; }
    const z = pg.flate ? zlib.deflateSync(Buffer.from(ops + pg.flate, 'latin1'), { level: 9 }).toString('latin1') : null;   // flate: extra ops, compressed
    const content = add(z ? `<< /Length ${z.length} /Filter /FlateDecode >>\nstream\n${z}\nendstream` : `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}endstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 ${helv} 0 R /F2 ${zhFont} 0 R >>${xobj} >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  if (pad > 0) { const line = '%' + 'x'.repeat(98) + '\n'; out += line.repeat(Math.ceil(pad / line.length)); }
  const offs = [];
  objs.forEach((body, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// The fixtures the suites share (R3): three pages (Letter, Letter, a 16:9 slide), a fourth for the page limit.
export const PAGE_TEXT = ['Cell biology lecture one', 'Page two: the membrane', 'Slide three: summary'];
export const ZH_LINE = '太初有道';
export const threePages = () => makePdf([
  { lines: [PAGE_TEXT[0], 'Mitochondria make energy.'], zh: ZH_LINE },
  { lines: [PAGE_TEXT[1]] },
  { w: 960, h: 540, lines: [PAGE_TEXT[2]] },
]);
export const fourPages = () => makePdf([1, 2, 3, 4].map((n) => ({ lines: ['Handout page ' + n] })));
// A scanned handout: each page's only text layer is its page number (what a scanner's stamp leaves); the words are
// in the picture alone. `realFirst` makes page 1 a real text page (a mixed PDF).
export const scannedPages = (n, { realFirst = false } = {}) => makePdf(Array.from({ length: n }, (_, i) =>
  ({ lines: [realFirst && i === 0 ? PAGE_TEXT[0] + ': Mitochondria make energy.' : String(i + 1)] })));
// A scan whose text layer is a scanner's or a library's stamp, longer than a page number: one page per stamp. The
// words a person reads are in the picture alone (no guess on the text's length can tell these from a real page).
export const SCAN_STAMPS = ['Scanned by CamScanner Pro.', 'Downloaded from the course library for private study use only Dec 2026.'];
export const stampedPages = (stamps = SCAN_STAMPS) => makePdf(stamps.map((s) => ({ w: 960, h: 540, lines: [s] })));   // a wide page: the 60-letter line fits (pdf.js leaves out glyphs past the edge)
// A one-page scan whose picture is `w` x `h` pixels (GPT review: a picture over max_image_px was dropped in silence).
export const imagePage = (w, h, line = 'A scanned page') => makePdf([{ lines: [line], image: { w, h } }]);
export const corrupt = () => Buffer.from('%PDF-1.4\nthis is not a real PDF body\n%%EOF\n', 'latin1');
// n plain pages (a long handout): the crash and real-speed Stop cases need more pages than a person can tap through.
export const manyPages = (n) => makePdf(Array.from({ length: n }, (_, i) => ({ lines: ['Handout page ' + (i + 1), 'Made up for the test.'] })));
// A hostile page: a small file whose ONE content stream inflates to `mb` MB of path operators (a "zip bomb" for the
// parser). Under every size and page cap; only the parse is long. Each segment is "m l S" (move, line, stroke).
export const bombPdf = (mb) => makePdf([{ lines: ['A page with a very long drawing'], flate: '10 10 m 20 20 l S\n'.repeat(Math.ceil(mb * 1024 * 1024 / 18)) }]);
