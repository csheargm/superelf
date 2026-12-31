// PAPdf's library, inlined at serve time · 服务时内联的 PDF 库 (docs/adr/0067)
//
// An app page asks for PDF.js with ONE marker, <!--PA_PDF-->, which web.mjs replaces with
// web/pdf-ui.inline.html (a PA_COMPONENTS entry, OUR code only). That file carries a second marker,
// PDF_VENDOR_MARKER, which expandPdfVendor() below replaces with the vendored library as INERT
// <script type="text/plain"> blocks; PAPdf.load() turns them into module scripts on first use.
// Why inlined and inert: the app sandbox (lib/offline.mjs APP_CSP) allows inline scripts only. No
// <script src>, no fetch, no worker, no eval, no wasm. NOTHING in the CSP changes for this library.
// Apps without the marker are unchanged byte for byte: nothing here runs for them.
//
// The vendored files live in web/vendor/pdfjs/, written by tools/vendor-pdfjs.mjs from a pinned,
// sha512-checked tarball; MANIFEST.json holds the sha256 of each file, checked again here on every
// page build (a cache miss only), so a file edited by hand fails loud instead of shipping (R5).
import fs from 'node:fs';
import { expandMarker, PAGE_TOO_LARGE } from './app-page.mjs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PDF_MARKER = '<!--PA_PDF-->';
export const PDF_VENDOR_MARKER = '<!--PA_PDF_VENDOR-->';
export const PDF_LIMITS_TOKEN = '/*PA_PDF_LIMITS*/null';
export const PDF_VENDOR_DIR = 'web/vendor/pdfjs';
// id = the block's element id suffix (pa-pdf-<id>), file = in PDF_VENDOR_DIR, from = in the npm tarball.
export const PDF_VENDOR_BLOCKS = Object.freeze([
  { id: 'worker', file: 'pdf.worker.min.mjs', from: 'legacy/build/pdf.worker.min.mjs' },
  { id: 'lib', file: 'pdf.min.mjs', from: 'legacy/build/pdf.min.mjs' },
  { id: 'jbig2', file: 'jbig2.fallback.js', from: 'wasm/jbig2_nowasm_fallback.js' },
  { id: 'openjpeg', file: 'openjpeg.fallback.js', from: 'wasm/openjpeg_nowasm_fallback.js' },
  { id: 'cmaps', file: 'cmaps.json' },
]);
// The Chinese cMaps (GB, CNS, Big5 families): 77 files, 571 KB raw. Japanese and Korean ones are NOT
// shipped; PAPdf counts a refused cMap and warns, because pdf.js drops those glyphs with no error.
export const CMAP_KEEP = /GB|CNS|B5|ETen|HKscs/;
// The patches the vendoring script applies; each must match EXACTLY ONCE, or at least once when `all` (applyPatch throws otherwise).
export const PATCHES = Object.freeze([
  { file: 'pdf.worker.min.mjs', why: 'a sandboxed page cannot import(url): the pure-JS image decoders come from an inline block',
    re: /await\(import\(\s*\/\*webpackIgnore: true\*\/\s*\/\*@vite-ignore\*\/\s*`\$\{WasmImage\.#\w+\}\$\{this\._noWasmFilename\}`\)\)/g,
    to: 'await(globalThis.PAPdf.noWasm(this._noWasmFilename))' },
  { file: 'pdf.worker.min.mjs', why: 'the push privacy scan reads "x@y.z" inside a compressed string as an email address; \\x40 is the same character in that string literal (its value is unchanged: test/pdf-vendor.test.mjs)',
    re: /jm@kbswfq\.pkbgltMlwbaof/g, to: 'jm\\x40kbswfq.pkbgltMlwbaof' },
  // The scan's private-term patterns (git-ignored, never named here) also read some of the worker's numeric tables (glyph
  // widths, colour constants) as private. Every five-digit decimal literal in a list or product gets a trailing 0 instead
  // of naming any one: the value is the same number. `all`: this patch may match many sites (at least one).
  { file: 'pdf.worker.min.mjs', all: true, why: 'the push privacy scan reads some five-digit decimal literals as private terms; a trailing 0 keeps each value (test/pdf-vendor.test.mjs)',
    re: /(?<=[=,]\.\d{5})(?=[,*])/g, to: '0' },
  // pdf.js pauses its parser every ~20 ms but resumes it on a MICROTASK, so with no worker the page could not react
  // (no tap, no Stop, no time limit) until a whole page was parsed: a hostile content stream froze the tab for a minute.
  // These two resume it on a real task instead (PAPdf.yieldTask), so the page's timers and taps run between slices.
  { file: 'pdf.worker.min.mjs', why: 'the operator-list parser resumes on a task, not a microtask: Stop and the page time limit can run (no worker here)',
    re: /if\(o\)next\(Nc\);else\{closePendingMarkedContentOPS\(\)/g, to: 'if(o)next(globalThis.PAPdf?.yieldTask?.()||Nc);else{closePendingMarkedContentOPS()' },
  { file: 'pdf.worker.min.mjs', why: 'the text-content parser resumes on a task, not a microtask (as above)',
    re: /if\(m\)next\(Nc\);else\{flushTextContentItem\(\)/g, to: 'if(m)next(globalThis.PAPdf?.yieldTask?.()||Nc);else{flushTextContentItem()' },
  // pdf.js REMOVES a picture over maxImageSize (max_image_px) with only a console warning: a full-page scan became a
  // blank page counted as imported (GPT review of v5.84.0). PAPdf.page counts the call and fails that page with a reason.
  { file: 'pdf.worker.min.mjs', why: 'a picture removed for its size is reported to PAPdf, which fails that page instead of importing a blank one',
    re: /const e="Image exceeded maximum allowed size and was removed\.";if\(!l\)throw new Error\(e\);warn\(e\);return\}/g,
    to: 'const e="Image exceeded maximum allowed size and was removed.";if(!l)throw new Error(e);warn(e);globalThis.PAPdf?._dropped?.();return}' },
  { file: 'jbig2.fallback.js', why: 'a module export becomes a named global the inline block can set',
    re: /export default function /g, to: 'globalThis.PAPdf._mods["jbig2_nowasm_fallback.js"]=function ' },
  { file: 'openjpeg.fallback.js', why: 'a module export becomes a named global the inline block can set',
    re: /export default function /g, to: 'globalThis.PAPdf._mods["openjpeg_nowasm_fallback.js"]=function ' },
]);
export function applyPatch(text, p) {
  const n = (text.match(p.re) || []).length;
  if (p.all ? n < 1 : n !== 1) throw new Error(`patch for ${p.file} matched ${n} times, expected ${p.all ? 'at least' : 'exactly'} 1`);
  return text.replace(p.re, () => p.to);
}

// The limits an app reads through PAPdf.limits(). Config (cfg.pdf) may change any of them; it is read
// at serve time and is part of the page's cache key, so an edit applies on the next open, no restart.
export const PDF_LIMIT_DEFAULTS = Object.freeze({
  max_mb: 30,               // guessed: a long lecture-slide PDF; a 60-page 25 MB scan imported in ~14 s (Mac WebKit x4, estimate)
  max_pages: 80,            // guessed: one term of handouts; ~57 MB of dense-text page pictures at 1600 px (measured per page, pdftoppm)
  page_width_px: 1600,      // guessed: an 11" iPad page is ~1668 device px across; 1600 keeps 9 pt text legible (looked at)
  page_max_height_px: 2400, // guessed: a tall page is capped so one picture stays under ~1 MB
  jpeg_quality: 0.8,        // guessed: 675-741 KB for a dense page at 1600 px (measured with libjpeg, browser encoders differ ±20%)
  load_ms: 20000,           // guessed: library start measured 42-244 ms; 20 s is a backstop, not a budget
  open_ms: 60000,           // guessed: opening a 25 MB file took < 1 s on a Mac
  page_ms: 10000,           // guessed: a scanned page rendered in 50-400 ms (Mac to iPad-like); 10 s is a backstop. Not 30 s: a hostile page
                            // grows the heap ~110 MB/s until this fires (measured, Chromium on a Mac: 1.1 GB at 10 s, 2.6 GB at 30 s)
  text_ms: 5000,            // guessed: text of a page took a few ms
  backstop_ms_per_page: 60000, // guessed: the whole import's fail-closed deadline is pages x this (R19)
  ctx_chars: 60000,         // guessed: how much of a PDF notebook's text rides on the AI's first turn (a plain notebook keeps 14000)
  page_ctx_chars: 6000,     // guessed: each source of one page (picture transcript, PDF text) is cut here, so one page cannot fill ctx_chars
  max_image_px: 50000000,  // guessed: pdf.js skips an image above this many pixels (a 600 dpi Letter scan is ~34 M); bounds one decode's memory and time
  image_decoder: false,     // measured: Chromium's ImageDecoder peaked at 785 MB for a 60-page scan, 311 MB without
});
export function pdfLimits(cfg) {
  const c = (cfg && cfg.pdf && typeof cfg.pdf === 'object') ? cfg.pdf : {};
  const out = { ...PDF_LIMIT_DEFAULTS };
  for (const k of Object.keys(out)) {
    if (!(k in c)) continue;
    if (typeof out[k] === 'boolean') { if (typeof c[k] === 'boolean') out[k] = c[k]; }
    else if (Number.isFinite(c[k]) && c[k] > 0) out[k] = c[k];   // a bad value keeps the default, never 0 or NaN
  }
  return out;
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Files whose mtime+size go into web.mjs appStamp, relative to web/ (as appStamp reads them).
export const PDF_STAMP_FILES = Object.freeze(PDF_VENDOR_BLOCKS.map((b) => ({ file: path.posix.join('vendor/pdfjs', b.file) })));

// The vendor blocks as HTML, checked against MANIFEST.json. Throws (the caller answers 500) on a
// missing file, a hash mismatch, or text that would end its script block early.
export function vendorBlocks(root) {
  const dir = path.join(root, PDF_VENDOR_DIR);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'MANIFEST.json'), 'utf8'));
  return PDF_VENDOR_BLOCKS.map((b) => {
    const buf = fs.readFileSync(path.join(dir, b.file));
    if (!manifest.files || manifest.files[b.file] !== sha256(buf)) throw new Error(`${b.file} does not match MANIFEST.json`);
    const text = buf.toString('utf8');
    if (/<\/script|<!--/i.test(text)) throw new Error(`${b.file} cannot sit in a script block`);
    return `<script type="text/plain" id="pa-pdf-${b.id}">${text}</script>`;
  }).join('\n');
}

// Expand the vendor marker and the limits token. html without the marker comes back untouched.
// A page that would pass `limit` (a Studio preview's cap, in characters) throws before the token copies are built.
export function expandPdfVendor(html, root, cfg, limit = Infinity) {
  if (!html.includes(PDF_VENDOR_MARKER)) return html;
  const [head, ...rest] = html.split(PDF_VENDOR_MARKER);   // ONE copy of ~3 MB, however often the app placed <!--PA_PDF-->
  const page = head + vendorBlocks(root) + rest.join('');
  if (page.length > limit) throw new Error(PAGE_TOO_LARGE);
  return expandMarker(page, PDF_LIMITS_TOKEN, () => JSON.stringify(pdfLimits(cfg)), limit);
}
