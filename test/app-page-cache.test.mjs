// Built app pages are cached · 应用页面构建缓存
//
// An app page is a pure function of the app file and the component files, and those change only
// when something on disk does — but every request rebuilt it: a readFileSync per component,
// ~500KB of string splicing, a SHA-1 over all of it for the ETag and a ~10ms gzip. Measured at
// 17.4ms per request, including requests that end in a 304 and send no body at all.
//
// The risk a cache brings is serving something stale, so what is pinned here is the KEY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { ROOT } from './helpers-app.mjs';

const WEB = fs.readFileSync(path.join(ROOT, 'web.mjs'), 'utf8');

test('the key is every input, by mtime AND size', () => {
  const fn = /function appStamp\(file\) \{[\s\S]*?\n\}/.exec(WEB);
  assert.ok(fn, 'appStamp must be findable');
  assert.match(fn[0], /st\.mtimeMs \+ ':' \+ st\.size/, 'the app file, both facts');
  assert.match(fn[0], /for \(const c of \[\.\.\.PA_COMPONENTS, \{ file: PA_THEME_FILE \}, \{ file: PA_TOUCH_FILE \}, \{ file: PA_REPLY_CLEAN_FILE \}, \{ file: PA_LANG_JS_FILE \}, \{ file: PA_INK_MERGE_FILE \}, \{ file: PA_NET_JS_FILE \}, \.\.\.PDF_STAMP_FILES\]\)/, 'and every component, plus the shared theme tokens, the touch base, the reply cleaner, PALang, the ink merge, PANet and the vendored PDF.js (ADR 0067)');
  // mtime alone misses two writes inside one millisecond, which a script editing several
  // components does routinely. Size alone misses a same-length edit — the exact hole that made
  // the save-skip guard drop cropped photos.
  assert.equal((fn[0].match(/st\.size/g) || []).length, 2, 'size is part of both halves of the key');
});

test('an unreadable input disables the cache rather than guessing', () => {
  const fn = /function appStamp\(file\) \{[\s\S]*?\n\}/.exec(WEB)[0];
  assert.equal((fn.match(/return null;/g) || []).length, 2, 'a failed stat on either side returns null');
  assert.match(WEB, /const hit = stamp && APP_CACHE\.get\(file\);/, 'and no stamp means no hit');
});

test('a page is cached only after it has been built', () => {
  // Caching before the build would remember a failure as a success, and it would be served until
  // a file changed.
  const i = WEB.indexOf('const entry = stamp ?');
  const j = WEB.indexOf('APP_CACHE.set(file, entry)');
  assert.ok(i > 0 && j > i, 'the entry is constructed, then stored');
  assert.ok(WEB.indexOf("html = html.split(c.marker).join(snippet)") < i, 'after the inlining loop');
});

test('the cached entry carries what the request would otherwise recompute', () => {
  assert.match(WEB, /\{ stamp, \.\.\.prepareHtml\(html\) \}/);
  assert.match(WEB, /\{ html, etag: etagOf\(html\) \}/, 'store HTML and ETag before a client chooses the encoding');
  assert.match(WEB, /const etagOf = \(html\) =>/, 'the ETag is computed by one named function');
});

test('passing no cache behaves exactly as before', () => {
  // Every other caller of sendHtml is unchanged, which is what makes this safe to land.
  assert.match(WEB, /function sendHtml\(res, html, extra = \{\}, cached = null\)/, 'the parameter is optional');
  assert.match(WEB, /const etag = \(cached && cached\.etag\) \|\| etagOf\(html\);/, 'and falls back to computing it');
});

test('built HTML compresses each requested representation once', async () => {
  const { encodedHtml } = await import('../lib/html-encoding.mjs');
  const page = {html:'A page with 文字'};
  assert.equal(encodedHtml(page, null, 6), page.html);
  assert.deepEqual(Object.keys(page), ['html']);
  for (const encoding of ['gzip', 'br']) {
    const bytes = encodedHtml(page, encoding, 6);
    assert.strictEqual(encodedHtml(page, encoding, 6), bytes);
  }
});

test('an upgraded notebook never reuses compressed bytes from the previous version', async t => {
  const port = await freePort(), root = mkWebRoot({ port }), server = startWeb(root);
  t.after(() => stopWeb(server));
  await waitReady(port);
  const file = path.join(root, 'workspace/apps/study/index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const open = (encoding, headers = {}) => fetch(`http://127.0.0.1:${port}/app/owner/study/`, {
    headers: { authorization: `Bearer ${OWNER_TOKEN}`, 'accept-encoding': encoding, ...headers },
  });
  fs.writeFileSync(file, '<title>First</title><!--PA_NOTE_UI-->');
  const first = await open('br');
  const etag = first.headers.get('etag');
  assert.equal(first.headers.get('content-encoding'), 'br');
  assert.match(await first.text(), /<title>First<\/title>/);
  assert.equal((await open('br', { 'if-none-match': etag })).status, 304);
  fs.writeFileSync(file, '<title>Updated</title><!--PA_NOTE_UI-->');
  const second = await open('br', { 'if-none-match': etag });
  assert.notEqual(second.headers.get('etag'), etag);
  const updated = await second.text();
  assert.match(updated, /<title>Updated<\/title>/);
  assert.equal(await (await open('gzip')).text(), updated);
});
