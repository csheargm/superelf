// 数据标签 · Data tags on GET /api/data (docs/adr/0060 phase P5, switch offline.data_etag, lib/data-etag.mjs).
// Against the REAL web.mjs over real HTTP on throwaway roots (never the live node): one node with the switch on (the
// default), one with it off (the control: today's answer exactly).
// Must hold (ADR 0060 P5): EVERY write path changes the tag (the routes are found by a scan of web.mjs and each is
// tried below); two devices write and then check; auth is checked before any 304, so a tag never tells an
// unauthorised caller that a path exists.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { SAVE_PAGES_PATH, psSplit, psSkeletonText, LEGACY_HELD_FILE } from '../lib/page-store.mjs';
import { CACHE_FIRST_DEFAULTS, offlineSettings } from '../lib/offline.mjs';
import { noneMatchHas } from '../lib/data-etag.mjs';
import { corsHeaders } from '../lib/local-origin.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = fs.readFileSync(path.join(REPO, 'web.mjs'), 'utf8');
const N = {};   // on / off: { port, root, web }
async function node(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { sync_ms: 150, ...offline } } });
  const web = startWeb(root); await waitReady(port); return { port, root, web };
}
before(async () => { N.on = await node({}); N.off = await node({ data_etag: false }); });
after(async () => { for (const n of Object.values(N)) { await stopWeb(n.web); rmTemp(n.root); } });

const rel = (name) => `data/notes/${name}`;
const get = (n, name, tag, headers = {}) => api(n.port, `/api/data/${rel(name)}`, { headers: { ...(tag ? { 'if-none-match': tag } : {}), ...headers } });
const post = (n, p, body) => api(n.port, p, { method: 'POST', body: JSON.stringify(body) });
const nb = (id, strokes) => ({ v: 2, id, pages: [{ id: 'p0', strokes: strokes.map((x, i) => ({ id: `s${i}`, c: '#141414', w: 0.002, p: [[x, x, 0.5]] })) }] });
// A local-first commit (web/local-save.js does the same): pages by their SHA-256, then the skeleton.
function commitBody(name, doc) {
  const split = psSplit(doc), hashes = split.pages.map((p) => createHash('sha256').update(p.text, 'utf8').digest('hex'));
  return { path: rel(name), skel: psSkeletonText(split, hashes), base: null, pages: Object.fromEntries(split.pages.map((p, i) => [hashes[i], p.text])) };
}
// Each test writes the files it reads, so any one test passes when run alone (node --test --test-name-pattern).
async function seed(n) {
  assert.equal((await post(n, SAVE_PAGES_PATH, commitBody('entry-a.json', nb('a', [0.1])))).status, 200);
  assert.equal((await post(n, '/api/save-data', { path: rel('whole.json'), data: JSON.stringify({ v: 1, x: 1 }) })).status, 200);
}
async function tagOf(n, name) {
  const r = await get(n, name); assert.equal(r.status, 200, `read ${name}`);
  const tag = r.headers.get('etag'); await r.text(); assert.ok(tag, `${name} answers a tag`); return tag;
}
// The tag before and after one write; the write must have changed what a reader gets, and the tag with it.
async function changes(name, write) {
  const before = await tagOf(N.on, name);
  const textBefore = await (await get(N.on, name)).text();
  await write();
  const r = await get(N.on, name, before);
  assert.equal(r.status, 200, `after the write, the old tag of ${name} gets the new text, never a 304`);
  const after = r.headers.get('etag'), text = await r.text();
  assert.notEqual(text, textBefore, 'the write changed what a reader gets (the case is not vacuous)');
  assert.ok(after && after !== before, 'and the tag changed with it');
  assert.equal((await get(N.on, name, after)).status, 304, 'the new tag is a 304');
}

test('the switch: data_etag is a boolean, ON by default; a non-boolean is refused at load', () => {
  assert.equal(CACHE_FIRST_DEFAULTS.data_etag, true);
  assert.equal(offlineSettings({ data_etag: false }).data_etag, false);
  assert.throws(() => offlineSettings({ data_etag: 'yes' }), /offline\.data_etag must be true or false/);
  assert.equal(noneMatchHas('"a", "b"', '"b"'), true); assert.equal(noneMatchHas('', '"b"'), false); assert.equal(noneMatchHas('"bb"', '"b"'), false);
  assert.equal(noneMatchHas('W/"b"', '"b"'), true, 'weak comparison (a compressing proxy weakens the tag)');
  for (const any of ['*', ' * ']) assert.equal(noneMatchHas(any, '"b"'), true, 'the wildcard names whatever tag the answer has (RFC 9110 13.1.2)');
  assert.equal(noneMatchHas('"*"', '"b"'), false, 'a quoted star is an ordinary tag, not the wildcard');
});

test('the home-node pairing (CORS) lets the shell read the tag with the switch on, and only then', () => {
  const req = { headers: { origin: 'https://pub.example', host: 'mac.local:8787' } }, cfg = { local_origin: 'http://mac.local:8787', public_base_url: 'https://pub.example' };
  assert.equal(corsHeaders(req, { ...cfg, offline: { data_etag: true } })['access-control-expose-headers'], 'etag');
  assert.equal(corsHeaders(req, { ...cfg, offline: { data_etag: false } })['access-control-expose-headers'], undefined, 'off: the headers of today');
  assert.match(corsHeaders(req, { ...cfg, offline: { data_etag: true } })['access-control-allow-headers'], /\bif-none-match\b/, 'the tag may be sent across the pairing');
});

test('switch on: a tagged 200, a 304 with no body for the same tag, a 200 for another tag; paged and whole files alike', async () => {
  await seed(N.on);
  for (const name of ['entry-a.json', 'whole.json']) {
    const r = await get(N.on, name), tag = r.headers.get('etag'), text = await r.text();
    assert.match(tag || '', /^"[A-Za-z0-9_-]{27}"$/, `${name}: the tag is web.mjs etagOf of the bytes`);
    assert.equal(r.headers.get('cache-control'), 'no-store', 'the browser still keeps no copy');
    const again = await get(N.on, name, tag);
    assert.equal(again.status, 304); assert.equal(await again.text(), '', 'a 304 carries no body');
    assert.equal(again.headers.get('etag'), tag);
    const any = await get(N.on, name, '*');
    assert.equal(any.status, 304, 'If-None-Match: * on a file that exists is a 304'); assert.equal(await any.text(), '');
    const other = await get(N.on, name, '"not-this-one"');
    assert.equal(other.status, 200); assert.equal(await other.text(), text, 'another tag: the whole text, as with none');
  }
});

test('switch off (the control): no tag, and a matching If-None-Match still gets the whole 200, exactly as today', async () => {
  await seed(N.on); await seed(N.off);
  for (const name of ['entry-a.json', 'whole.json']) {
    const tag = await tagOf(N.on, name);   // a real tag, or the "matching" below would be vacuous
    const r = await get(N.off, name, tag);
    assert.equal(r.status, 200); assert.equal(r.headers.get('etag'), null, 'no tag with the switch off');
    assert.ok((await r.text()).length > 0);
  }
  const head = (r) => [...r.headers.keys()].filter((k) => k !== 'date').sort();
  const any = await get(N.off, 'entry-a.json', '*');
  assert.equal(any.status, 200, 'switch off: the wildcard gets the whole 200 too'); await any.text();
  const plain = await get(N.off, 'entry-a.json'); await plain.text();
  const tagged = await get(N.off, 'entry-a.json', '"x"'); await tagged.text();
  assert.deepEqual(head(tagged), head(plain), 'the same headers whether a tag is sent or not');
});

test('auth before any 304: no session or a bad one gets 401 with no tag, even with the right tag', async () => {
  await seed(N.on);
  const tag = await tagOf(N.on, 'entry-a.json');
  for (const authorization of ['', 'Bearer not-a-session']) {
    for (const name of ['entry-a.json', 'never-written.json']) {
      const r = await fetch(`http://127.0.0.1:${N.on.port}/api/data/${rel(name)}`, { headers: { authorization, 'if-none-match': tag } });
      assert.equal(r.status, 401, `${name} with "${authorization}": 401, never 304 or 404`);
      assert.equal(r.headers.get('etag'), null, 'and no tag');
      await r.text();
      const any = await fetch(`http://127.0.0.1:${N.on.port}/api/data/${rel(name)}`, { headers: { authorization, 'if-none-match': '*' } });
      assert.equal(any.status, 401, 'the wildcard never tells an unauthorised caller that a path exists'); await any.text();
    }
  }
});

// ── Every write path changes the tag ───────────────────────────────────────────────────────────────────────────────
// The writers of app data (lib/appdata.mjs, lib/page-store.mjs) web.mjs calls, and the route each runs in. A new
// writer or a new route that writes app data fails the scan below until it gets a case here (R6).
const WRITERS = ['saveAppData', 'restoreAppData', 'storePages', 'commitPages', 'applyAdds', 'afterWholeSave', 'importHeldBeside', 'importLegacyHeldInk', 'dropPages'];
const CASES = {
  'POST /api/save-data': () => changes('w-save.json', () => post(N.on, '/api/save-data', { path: rel('w-save.json'), data: JSON.stringify(nb('w', [0.1, 0.2])) })),
  [`POST ${SAVE_PAGES_PATH}`]: async () => {
    await changes('w-pages.json', () => post(N.on, SAVE_PAGES_PATH, commitBody('w-pages.json', nb('w', [0.1, 0.3]))));   // a commit
    await changes('w-pages.json', () => post(N.on, SAVE_PAGES_PATH, { path: rel('w-pages.json'), adds: { p0: [{ id: 'held1', p: [[0.5, 0.5, 0.5]] }] } }));   // pending adds
    // Pages with no skeleton (a sender's first batch) change nothing a reader gets: the tag stays, correctly.
    const tag = await tagOf(N.on, 'w-pages.json'), extra = commitBody('w-pages.json', nb('w', [0.9]));
    assert.equal((await post(N.on, SAVE_PAGES_PATH, { path: rel('w-pages.json'), pages: extra.pages })).status, 200);
    assert.equal((await get(N.on, 'w-pages.json', tag)).status, 304, 'pages alone: same text, same tag');
  },
  'POST /api/restore-data': () => changes('w-restore.json', () => post(N.on, '/api/restore-data', { path: rel('w-restore.json') })),
  // The v5.63.7 held-ink import runs inside the read itself: the tag is taken after it, from the text sent.
  'GET /api/data/': () => changes('entry-held.json', () => fs.writeFileSync(path.join(N.on.root, 'workspace', 'data', 'notes', LEGACY_HELD_FILE),
    JSON.stringify({ v: 1, id: 'held-ink', pages: [{ id: 'held::p0::t1', strokes: [{ c: '#141414', w: 0.002, p: [[0.7, 0.7, 0.5]] }] }] }))),
};
// What no route does: the AI's own file tools, an app edit, a restore by hand write the file on disk directly.
const DISK = () => changes('w-disk.json', () => fs.writeFileSync(path.join(N.on.root, 'workspace', rel('w-disk.json')), JSON.stringify({ v: 1, by: 'disk' })));

test('scan: the routes of web.mjs that write app data are exactly the pinned ones', () => {
  const lines = WEB.split('\n'), found = new Set();
  const route = (i) => { for (let j = i; j >= 0; j--) { const m = /if \(req\.method === '([A-Z]+)' && p(?: === |\.startsWith\()([^)&]+)/.exec(lines[j]); if (m) return `${m[1]} ${m[2].replace(/['`]/g, '').replace('SAVE_PAGES_PATH', SAVE_PAGES_PATH).replace('${', '').replace('}', '')}`; } return '?'; };
  const callers = (name) => lines.map((l, i) => [l, i]).filter(([l]) => new RegExp(`\\b${name}\\(`).test(l) && !/^\s*(import|\/\/)/.test(l));
  // heldImport is the route-side wrapper of importHeldBeside; its callers are routes too.
  for (const name of [...WRITERS, 'heldImport']) for (const [l, i] of callers(name)) { if (/const heldImport = /.test(l)) continue; found.add(route(i)); }
  assert.deepEqual([...found].sort(), Object.keys(CASES).sort(), 'every route that writes app data has a case in CASES (and no case is stale)');
  const imported = new Set((WEB.match(/import \{([^}]+)\} from '\.\/lib\/(?:appdata|page-store)\.mjs'/g) || []).flatMap((s) => s.replace(/^import \{|\} from.*$/g, '').split(',').map((x) => x.trim())));
  for (const name of imported) {
    const src = fs.readFileSync(path.join(REPO, 'lib', 'appdata.mjs'), 'utf8') + fs.readFileSync(path.join(REPO, 'lib', 'page-store.mjs'), 'utf8');
    const body = (new RegExp(`export function ${name}\\([\\s\\S]*?\\n\\}`).exec(src) || [''])[0];
    if (/writeFileAtomic|saveAppData|fs\.rmSync|storePages|applyAdds|importLegacyHeldInk/.test(body)) assert.ok(WRITERS.includes(name), `web.mjs imports the writer ${name}: add it to WRITERS and its route to CASES`);
  }
});

test('scan: the tag is made from the bytes the route sends, never from a file time', () => {
  const route = WEB.slice(WEB.indexOf("if (req.method === 'GET' && p.startsWith('/api/data/'))"), WEB.indexOf("if (req.method === 'POST' && p === '/api/upload')"));
  assert.match(route, /if \(cfg\.offline\.data_etag\) \{ let body = text;[^\n]*\n\s*return sendTagged\(res, send, \{ body, tag: etagOf\(body\),/, 'tag = etagOf(the body sendTagged sends)');
  assert.doesNotMatch(route, /mtime|statSync/, 'no file time in the data route');
});

for (const [name, run] of Object.entries(CASES)) test(`write path ${name} changes the tag`, async () => {
  if (name === 'POST /api/save-data') assert.equal((await post(N.on, '/api/save-data', { path: rel('w-save.json'), data: JSON.stringify(nb('w', [0.1])) })).status, 200);
  if (name === `POST ${SAVE_PAGES_PATH}`) assert.equal((await post(N.on, SAVE_PAGES_PATH, commitBody('w-pages.json', nb('w', [0.1])))).status, 200);
  if (name === 'POST /api/restore-data') {   // two saves a day apart are not needed: the first save's .bak is the earlier version
    assert.equal((await post(N.on, '/api/save-data', { path: rel('w-restore.json'), data: JSON.stringify({ v: 1, n: 1 }) })).status, 200);
    assert.equal((await post(N.on, '/api/save-data', { path: rel('w-restore.json'), data: JSON.stringify({ v: 1, n: 2 }) })).status, 200);
  }
  if (name === 'GET /api/data/') assert.equal((await post(N.on, SAVE_PAGES_PATH, commitBody('entry-held.json', nb('held', [0.1])))).status, 200);
  await run();
});
test('a write on disk by no route (the AI\'s file tools, an app edit) changes the tag too', async () => {
  fs.mkdirSync(path.join(N.on.root, 'workspace', 'data', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(N.on.root, 'workspace', rel('w-disk.json')), JSON.stringify({ v: 1, by: 'app' }));
  await DISK();
});

test('two devices: A and B hold the same tag; A writes; B checks with its old tag and gets A\'s text; then B writes and A checks', async () => {
  assert.equal((await post(N.on, SAVE_PAGES_PATH, commitBody('entry-two.json', nb('two', [0.1])))).status, 200);
  const a0 = await tagOf(N.on, 'entry-two.json'), b0 = await tagOf(N.on, 'entry-two.json');
  assert.equal(a0, b0, 'same text, same tag on both devices');
  assert.equal((await post(N.on, SAVE_PAGES_PATH, commitBody('entry-two.json', nb('two', [0.1, 0.4])))).status, 200);   // A writes page p0
  const b = await get(N.on, 'entry-two.json', b0);
  assert.equal(b.status, 200, 'B\'s check is not a 304'); const bText = await b.text(), b1 = b.headers.get('etag');
  assert.equal(JSON.parse(bText).pages[0].strokes.length, 2, 'B gets A\'s stroke'); assert.notEqual(b1, b0);
  assert.equal((await get(N.on, 'entry-two.json', a0)).status, 200, 'A\'s own pre-write tag is stale too');
  assert.equal((await post(N.on, SAVE_PAGES_PATH, { path: rel('entry-two.json'), adds: { p0: [{ id: 'fromB', p: [[0.6, 0.6, 0.5]] }] } })).status, 200);   // B writes
  const a = await get(N.on, 'entry-two.json', b1);
  assert.equal(a.status, 200); assert.equal(JSON.parse(await a.text()).pages[0].strokes.length, 3, 'A gets B\'s stroke; nothing lost');
});

// Nightly review 2026-12-18: the list was cut at every comma, so the quoted tag "a,*,b" left a bare `*` (the wildcard).
test('a quoted tag holding a comma and a star is one ordinary tag, never the wildcard; real lists and the wildcard still work', () => {
  assert.equal(noneMatchHas('"abc,*,def"', '"zzz"'), false, 'no false 304 for a changed answer');
  assert.equal(noneMatchHas('"abc,*,def"', '"abc,*,def"'), true, 'the tag itself still matches');
  assert.equal(noneMatchHas('"a,b", "c"', '"zzz"'), false); assert.equal(noneMatchHas('"a,b",W/"zzz"', '"zzz"'), true);
  assert.equal(noneMatchHas('"a", *', '"zzz"'), true, 'CONTROL: a star outside quotes is the wildcard');
  for (const bad of ['"old"*', '"old""zzz"', '"old" "zzz"', '"zzz', 'bogus, *', 'W/, *', 'zzz']) assert.equal(noneMatchHas(bad, '"zzz"'), false, `a malformed list names nothing: ${bad}`);
  assert.equal(noneMatchHas('"a" , "zzz" ,', '"zzz"'), true, 'CONTROL: spaces and a trailing comma are a list');
});
