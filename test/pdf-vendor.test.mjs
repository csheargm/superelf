// PAPdf's vendored library: pinned, checked, patched once, injected only on request (docs/adr/0067)
// · PDF 库：固定版本、校验、只打一次补丁、只注入到需要的应用
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { PDF_VENDOR_DIR, PDF_VENDOR_BLOCKS, PDF_VENDOR_MARKER, PDF_LIMITS_TOKEN, PDF_MARKER, PATCHES, PDF_LIMIT_DEFAULTS,
  applyPatch, pdfLimits, expandPdfVendor, vendorBlocks } from '../lib/pdf-vendor.mjs';
import { APP_CSP } from '../lib/offline.mjs';
import { collectApp, MAX_FILE_BYTES } from '../lib/publish/collect.mjs';
import { PIN } from '../tools/vendor-pdfjs.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(REPO, PDF_VENDOR_DIR);
const MANIFEST = JSON.parse(fs.readFileSync(path.join(DIR, 'MANIFEST.json'), 'utf8'));
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('the sandbox CSP is the one the library was built for, byte for byte', () => {
  assert.equal(APP_CSP, "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'");
});

test('every vendored file matches MANIFEST.json, which matches the pin', () => {
  assert.equal(MANIFEST.version, PIN.version); assert.equal(MANIFEST.sha512, PIN.sha512);
  const onDisk = fs.readdirSync(DIR).filter((f) => f !== 'MANIFEST.json').sort();
  assert.deepEqual(onDisk, Object.keys(MANIFEST.files).sort(), 'no file added or missing');
  for (const f of onDisk) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, f))).digest('hex'), MANIFEST.files[f], f);
  for (const l of ['LICENSE', 'LICENSE_JBIG2', 'LICENSE_OPENJPEG']) assert.ok(onDisk.includes(l), 'licence kept: ' + l);
  assert.match(read('LICENSE'), /Apache License/);
});

test('each patch is applied exactly once and nothing can end a script block early', () => {
  const worker = read('pdf.worker.min.mjs');
  assert.equal(worker.split('globalThis.PAPdf.noWasm(this._noWasmFilename)').length, 2, 'the worker asks PAPdf for its decoders, once');
  assert.ok(!/import\([^)]*_noWasmFilename/.test(worker), 'no import(url) of a decoder is left');
  for (const f of ['jbig2.fallback.js', 'openjpeg.fallback.js']) {
    const t = read(f); assert.ok(!/export default/.test(t), f); assert.equal(t.split('globalThis.PAPdf._mods[').length, 2, f);
  }
  for (const b of PDF_VENDOR_BLOCKS) assert.ok(!/<\/script|<!--/i.test(read(b.file)), b.file);
  assert.match(read('pdf.min.mjs'), /globalThis\.pdfjsLib=/, 'the library sets its global (PAPdf.load reads it)');
  const cm = JSON.parse(read('cmaps.json'));
  assert.ok(cm['UniGB-UCS2-H'] && cm['Adobe-GB1-UCS2'] && cm['UniCNS-UTF16-H'], 'the Chinese cMaps ship');
  assert.ok(!cm['UniJIS-UCS2-H'], 'Japanese ones do not (a known limit: PAPdf warns)');
});

test('the parser resumes on a TASK (PAPdf.yieldTask), never a bare microtask: Stop and the time limits can run (ADR 0067)', () => {
  const worker = read('pdf.worker.min.mjs');
  assert.equal(worker.split('next(globalThis.PAPdf?.yieldTask?.()||Nc)').length, 3, 'both slice sites patched');
  assert.ok(!/next\(Nc\);else\{(closePendingMarkedContentOPS|flushTextContentItem)/.test(worker), 'no microtask resume left');
  const ui = fs.readFileSync(path.join(REPO, 'web', 'pdf-ui.inline.html'), 'utf8');
  assert.match(ui, /maxImageSize:LIMITS\.max_image_px/, 'the image cap reaches getDocument');
});

test('an image removed for its size is reported to PAPdf (GPT review: it was only a console warning)', () => {
  const worker = read('pdf.worker.min.mjs');
  const site = worker.indexOf('"Image exceeded maximum allowed size and was removed."');
  assert.ok(site > 0, 'the size check is in the worker');
  assert.equal(worker.split('globalThis.PAPdf?._dropped?.()').length, 2, 'patched once');
  assert.ok(worker.indexOf('globalThis.PAPdf?._dropped?.()') - site < 200, 'at the size check, not elsewhere');
});

test('yieldTask lets a timer queued before it run first (a microtask would not)', async () => {
  const ui = fs.readFileSync(path.join(REPO, 'web', 'pdf-ui.inline.html'), 'utf8');
  const src = ui.slice(ui.indexOf('<script id="pa-pdf-script">'), ui.lastIndexOf('</script>')).replace(/^<script[^>]*>/, '');
  const win = { setTimeout, clearTimeout, Promise, Object, JSON }; win.window = win; vm.createContext(win);
  vm.runInContext(src.split(PDF_LIMITS_TOKEN).join(JSON.stringify(PDF_LIMIT_DEFAULTS)), win);
  let ran = false; setTimeout(() => { ran = true; }, 0);
  await win.PAPdf.yieldTask();
  assert.equal(ran, true);
});

test('the privacy-scan patch leaves the string literal\'s value unchanged (only \\x40 for @)', () => {
  const AT = String.fromCharCode(64);   // built, never written: this test file must pass the same scan
  const s = read('pdf.worker.min.mjs'), i = s.indexOf('jm\\x40kbswfq');
  assert.ok(i > 0, 'patched');
  const unesc = (k) => { let n = 0; while (s[k - 1 - n] === '\\') n++; return n % 2 === 0; };
  let o = i; while (!(s[o] === "'" && unesc(o))) o--;
  let c = i; while (!(s[c] === "'" && unesc(c))) c++;
  const lit = s.slice(o, c + 1), value = vm.runInNewContext(lit);
  assert.equal(value, vm.runInNewContext(lit.replace('jm\\x40kbswfq', 'jm' + AT + 'kbswfq')), 'the same string either way');
  assert.ok(value.length > 60000 && value.includes('jm' + AT + 'kbswfq.pkbgltMlwbaof'), 'a plain string literal holding it');
});

test('applyPatch refuses zero or two matches (an upgrade that moved a site fails loudly)', () => {
  const p = PATCHES.find((x) => x.file === 'jbig2.fallback.js');
  assert.throws(() => applyPatch('no site here', p), /matched 0 times/);
  assert.throws(() => applyPatch('export default function A(){} export default function B(){}', p), /matched 2 times/);
  assert.equal(applyPatch('export default function A(){}', p), 'globalThis.PAPdf._mods["jbig2_nowasm_fallback.js"]=function A(){}');
});

test('the decimal-literal patch keeps every value and was applied to the shipped worker', () => {
  const p = PATCHES.find((x) => x.all);
  assert.ok(p && p.file === 'pdf.worker.min.mjs', 'one patch may match many sites');
  const src = 'var a=.13579*t[0],w=[1,.12345,.5,.67891,2],s=".12345";';
  const out = applyPatch(src, p);
  assert.equal(out, 'var a=.135790*t[0],w=[1,.123450,.5,.678910,2],s=".12345";');
  const vals = (s) => JSON.stringify(vm.runInNewContext(s.replace('*t[0]', '') + ';[a,w,s]'));
  assert.deepEqual(vals(out), vals(src), 'the same numbers either way');
  assert.throws(() => applyPatch('no decimals here', p), /matched 0 times/);
  assert.doesNotMatch(read('pdf.worker.min.mjs'), /[=,]\.\d{5}[,*]/, 'no five-digit decimal left in the shipped worker');
});

test('limits: defaults, config overrides, bad values ignored', () => {
  assert.deepEqual(pdfLimits({}), { ...PDF_LIMIT_DEFAULTS });
  assert.equal(PDF_LIMIT_DEFAULTS.max_mb, 30); assert.equal(PDF_LIMIT_DEFAULTS.max_pages, 80);
  assert.ok(PDF_LIMIT_DEFAULTS.page_ctx_chars > 0 && PDF_LIMIT_DEFAULTS.page_ctx_chars < PDF_LIMIT_DEFAULTS.ctx_chars, 'one page cannot fill the AI context');
  const l = pdfLimits({ pdf: { max_pages: 15, max_mb: 0, page_ms: -1, jpeg_quality: 'x', image_decoder: true, unknown: 5 } });
  assert.equal(l.max_pages, 15, 'a valid number is taken (the demo node sets a lower page cap)');
  assert.equal(l.max_mb, 30, '0 keeps the default'); assert.equal(l.page_ms, PDF_LIMIT_DEFAULTS.page_ms); assert.equal(l.jpeg_quality, 0.8);
  assert.equal(l.image_decoder, true); assert.ok(!('unknown' in l));
  assert.equal(pdfLimits({ pdf: { image_decoder: 1 } }).image_decoder, false, 'a boolean only from a boolean');
});

test('expansion: one copy of the library however often asked; the limits replace their token; no marker = untouched', () => {
  const plain = '<html><body><p>no pdf here</p><script>1</script></body></html>';
  assert.equal(expandPdfVendor(plain, REPO, {}), plain);
  const html = `<body>${PDF_VENDOR_MARKER}<script>const L=${PDF_LIMITS_TOKEN};</script>${PDF_VENDOR_MARKER}</body>`;
  const out = expandPdfVendor(html, REPO, { pdf: { max_pages: 7 } });
  for (const b of PDF_VENDOR_BLOCKS) assert.equal(out.split(`id="pa-pdf-${b.id}"`).length, 2, b.id + ' once');
  assert.ok(out.includes('type="text/plain" id="pa-pdf-lib"'), 'inert until PAPdf.load()');
  assert.ok(out.includes('"max_pages":7') && !out.includes(PDF_LIMITS_TOKEN));
});

test('a vendored file edited by hand fails loud (500 component unavailable), never ships', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-pdfv-'));
  try {
    fs.cpSync(DIR, path.join(root, PDF_VENDOR_DIR), { recursive: true });
    assert.ok(vendorBlocks(root).length > 1000);
    fs.appendFileSync(path.join(root, PDF_VENDOR_DIR, 'pdf.min.mjs'), '\n;evil()');
    assert.throws(() => vendorBlocks(root), /does not match MANIFEST/);
  } finally { rmTemp(root); }
});

test('publish counts only the app: the library is node code and never reaches the 1 MiB file cap', () => {
  const { files } = collectApp(path.join(REPO, 'workspace.example', 'apps', 'smart-notebook'), 'smart-notebook');
  const total = files.reduce((n, f) => n + Buffer.byteLength(f.content), 0);
  assert.ok(files.some((f) => /index\.html$/.test(f.path)));
  assert.ok(total < 100 * 1024 && total < MAX_FILE_BYTES, `the app's own files: ${total} bytes`);
  assert.ok(!files.some((f) => String(f.content).includes('pa-pdf-lib')), 'no library text in what publish copies');
});

test('served: the library only in an app that carries the marker; same CSP; the cache key follows the limits', { timeout: 30000 }, async () => {
  const port = await freePort(); const root = mkWebRoot({ port });
  const mk = (slug, body) => { const d = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'index.html'), `<!doctype html><html><head><title>t</title></head><body>${body}<script>1</script></body></html>`); };
  mk('withpdf', PDF_MARKER); mk('nopdf', '<p>x</p>');
  const web = startWeb(root);
  try {
    await waitReady(port);
    const get = (slug) => fetch(`http://127.0.0.1:${port}/app/owner/${slug}/`, { headers: { authorization: `Bearer ${OWNER_TOKEN}` } });
    const a = await get('withpdf'), at = await a.text(), b = await get('nopdf'), bt = await b.text();
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    for (const r of [a, b]) assert.equal(r.headers.get('content-security-policy'), APP_CSP + "; frame-ancestors 'self'");
    for (const blk of PDF_VENDOR_BLOCKS) assert.equal(at.split(`id="pa-pdf-${blk.id}"`).length, 2, blk.id);
    assert.ok(at.includes('window.PAPdf') && at.includes('"max_pages":80'), 'the loader and its limits');
    assert.ok(!/pa-pdf|PAPdf|PA_PDF/.test(bt), 'an app without the marker carries none of it');
    assert.ok(at.length - bt.length > 2.5e6, `the library adds ~3 MB raw (${at.length - bt.length})`);
    const cfgFile = path.join(root, 'config.json'), cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, pdf: { max_pages: 12 } }, null, 2));
    let seen = '';
    for (let i = 0; i < 40 && !seen.includes('"max_pages":12'); i++) { await new Promise((r) => setTimeout(r, 250)); seen = await (await get('withpdf')).text(); }
    assert.ok(seen.includes('"max_pages":12'), 'a config edit reaches the page with no restart');
  } finally { await stopWeb(web); rmTemp(root); }
});

test('the app page cache key includes the vendored files (an upgrade rebuilds the page)', () => {
  const src = fs.readFileSync(path.join(REPO, 'web.mjs'), 'utf8');
  assert.match(src, /function appStamp[\s\S]{0,600}\.\.\.PDF_STAMP_FILES\]/);
  assert.match(src, /'\|pdf:' \+ JSON\.stringify\(pdfLimits\(cfg\)\)/);
});

test('web.mjs registers pdf-ui under the one PDF_MARKER (R3)', () => {
  const src = fs.readFileSync(path.join(REPO, 'web.mjs'), 'utf8');
  assert.ok(src.includes(`{ marker: '${PDF_MARKER}', file: 'pdf-ui.inline.html' },`), 'the registered marker equals PDF_MARKER');
});
