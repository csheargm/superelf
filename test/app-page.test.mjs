// Nightly review 2026-12-31: a Studio preview checked its size while inlining the components only. Every later
// marker (the PDF limits, PALang, PANet, the ink merge, the reply cleaner, the build id) was expanded unchecked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { expandMarker, PAGE_TOO_LARGE } from '../lib/app-page.mjs';
import { expandPdfVendor, PDF_VENDOR_MARKER, PDF_LIMITS_TOKEN } from '../lib/pdf-vendor.mjs';

test('a marker is replaced everywhere, and a page that would pass the limit is refused before it is built', () => {
  assert.equal(expandMarker('a<!--M-->b<!--M-->', '<!--M-->', 'xy'), 'axybxy');
  assert.equal(expandMarker('plain', '<!--M-->', () => { throw new Error('not read'); }, 1), 'plain', 'no marker: the text is never read');
  const page = '<!--M-->'.repeat(1000), text = 'x'.repeat(10000);
  assert.equal(expandMarker(page, '<!--M-->', text, 10_000_000).length, 10_000_000, 'exactly at the limit passes');
  assert.throws(() => expandMarker(page, '<!--M-->', text, 9_999_999), { message: PAGE_TOO_LARGE });
  assert.equal(expandMarker(page, '<!--M-->', () => text).length, 10_000_000, 'an installed page has no limit');
});

test('the PDF step refuses an oversize preview too: the library itself, and many copies of the limits token', () => {
  const small = '<body>' + PDF_VENDOR_MARKER + '</body>';
  const whole = expandPdfVendor(small, ROOT, {}).length;
  assert.throws(() => expandPdfVendor(small, ROOT, {}, whole - 1), { message: PAGE_TOO_LARGE });
  const tokens = small + ('<script>const L=' + PDF_LIMITS_TOKEN + ';</script>').repeat(5000);
  const grown = expandPdfVendor(tokens, ROOT, {});
  assert.ok(grown.length > whole + tokens.length - small.length, 'each token grows');
  assert.throws(() => expandPdfVendor(tokens, ROOT, {}, grown.length - 1), { message: PAGE_TOO_LARGE });
  assert.equal(expandPdfVendor(tokens, ROOT, {}, grown.length), grown);
});

test('after the components, the one assembly expands every marker through the checked helper', () => {
  const web = fs.readFileSync(path.join(ROOT, 'web.mjs'), 'utf8');
  const from = web.indexOf('function buildAppHtml('), body = web.slice(from, web.indexOf('\n}', from));
  assert.match(body, /html = expandComponents\(html, limit\);\n\s*html = expandPdfVendor\(html, ROOT, cfg, limit\);/);
  assert.match(body, /const put = \(marker, text\) => \{ html = expandMarker\(html, marker, text, limit\); \};/);
  assert.equal(/\.split\([^)]*\)\s*\.join\(/.test(body), false, 'no unchecked split/join is left in the assembly');
  for (const marker of ['PA_COPY_TITLE_MARKER', 'PA_LANG_MARKER', 'PA_NET_MARKER', 'PA_INK_MERGE_MARKER', 'PA_REPLY_CLEAN_MARKER', 'PA_LANG_BOTH', 'BUILD_MARKER']) {
    assert.ok(body.includes('put(' + marker + ','), marker);
  }
});
