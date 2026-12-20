#!/usr/bin/env node
// Vendor PDF.js into web/vendor/pdfjs/ · 把 PDF.js 放进 web/vendor/pdfjs/ (docs/adr/0067)
//
// A DEVELOPER script. The node never runs it and never fetches anything: the files it writes are
// committed, and web.mjs inlines them into an app page that carries <!--PA_PDF--> (lib/pdf-vendor.mjs).
//
//   node tools/vendor-pdfjs.mjs            download the pinned tarball, verify, extract, patch, write
//   node tools/vendor-pdfjs.mjs --tgz F    the same from a tarball already on disk (still verified)
//
// Upgrading = change PIN below, run this, read the diff of MANIFEST.json, get a review. The script
// refuses a tarball whose sha512 differs from the pin, and each patch must match EXACTLY ONCE (an `all` patch: at least once), so an
// upgrade that moved a patch site fails loudly instead of shipping an unpatched file.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PDF_VENDOR_DIR, PDF_VENDOR_BLOCKS, CMAP_KEEP, PATCHES, applyPatch } from '../lib/pdf-vendor.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PIN = Object.freeze({
  name: 'pdfjs-dist', version: '6.5.438',
  tarball: 'https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz',
  sha512: 'vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==',
});
const FETCH_MS = 120000;   // one 9 MB download; guessed, generous for a slow link (R19)

// The minimal ustar reader npm tarballs need (regular files only, 512-byte blocks, GNU long names unused by npm).
function untar(buf) {
  const out = new Map();
  for (let off = 0; off + 512 <= buf.length;) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const name = (str(345, 500) ? str(345, 500) + '/' : '') + str(0, 100);
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = str(156, 157) || '0';
    if (type === '0') out.set(name, buf.subarray(off + 512, off + 512 + size));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

async function tarball(argv) {
  const at = argv.indexOf('--tgz');
  if (at >= 0) return fs.readFileSync(argv[at + 1]);
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), FETCH_MS);
  try { const r = await fetch(PIN.tarball, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); }
  finally { clearTimeout(t); }
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

export async function main(argv = process.argv.slice(2)) {
  const tgz = await tarball(argv);
  const got = crypto.createHash('sha512').update(tgz).digest('base64');
  if (got !== PIN.sha512) throw new Error(`tarball sha512 mismatch: refusing to vendor (${got})`);
  const files = untar(zlib.gunzipSync(tgz));
  const take = (p) => { const b = files.get('package/' + p); if (!b) throw new Error('missing in tarball: ' + p); return b.toString('utf8'); };
  const dir = path.join(ROOT, PDF_VENDOR_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const b of PDF_VENDOR_BLOCKS) {
    if (b.id === 'cmaps') continue;
    let text = take(b.from);
    for (const p of PATCHES.filter((x) => x.file === b.file)) text = applyPatch(text, p);   // throws unless exactly one match
    out[b.file] = text;
  }
  const cmaps = {};
  for (const [name, buf] of files) {
    const m = /^package\/cmaps\/(.+)\.bcmap$/.exec(name);
    if (m && CMAP_KEEP.test(m[1])) cmaps[m[1]] = buf.toString('base64');
  }
  out['cmaps.json'] = JSON.stringify(cmaps);
  for (const [f, text] of Object.entries(out)) {
    if (/<\/script|<!--/i.test(text)) throw new Error(f + ' contains "</script" or "<!--": it cannot sit inside a script block');
    fs.writeFileSync(path.join(dir, f), text);
  }
  for (const [from, to] of [['LICENSE', 'LICENSE'], ['wasm/LICENSE_JBIG2', 'LICENSE_JBIG2'], ['wasm/LICENSE_OPENJPEG', 'LICENSE_OPENJPEG'],
    ['wasm/LICENSE_PDFJS_JBIG2', 'LICENSE_PDFJS_JBIG2'], ['wasm/LICENSE_PDFJS_OPENJPEG', 'LICENSE_PDFJS_OPENJPEG']]) fs.writeFileSync(path.join(dir, to), take(from));
  const manifest = { ...PIN, tarballSha256: sha256(tgz), cmaps: Object.keys(cmaps).length,
    patches: PATCHES.map((p) => ({ file: p.file, why: p.why, to: p.to })),
    files: Object.fromEntries(fs.readdirSync(dir).filter((f) => f !== 'MANIFEST.json').sort().map((f) => [f, sha256(fs.readFileSync(path.join(dir, f)))])) };
  fs.writeFileSync(path.join(dir, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((m) => { console.log(`vendored ${m.name} ${m.version}: ${Object.keys(m.files).length} files`); },
    (e) => { console.error('vendor-pdfjs: ' + e.message); process.exit(1); });
}
