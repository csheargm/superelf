// Offline-first (docs/plans/offline-first.md) — the server side of the app bundle: the service
// worker's URL, the probe the shell uses to learn whether its sandboxed iframe is served by the
// worker, the tunables the shell reads at use time, and the CSP the srcdoc route carries.
import fs from 'node:fs';
import path from 'node:path';
import { BOOK_IDS, TRANSLATIONS } from './bible.mjs';
import { TOMBSTONE_KEEP_DAYS } from './page-store.mjs';

export const SW_PATH = '/sw.js';                 // served by web.mjs from web/sw.js, scope /
export const SW_PROBE_PATH = '/pa-sw-probe';     // answered ONLY by the worker; the node answers an empty 204, signed in or not
export const OFFLINE_CONFIG_PATH = '/api/offline-config';
export const PA_BUNDLE_KIND = 'pa-bundle';       // shell → worker: {kind, build} after every load
export const PA_SW_PROBE_KIND = 'pa-sw-probe';   // probe page → shell: the worker served an iframe navigation
export const BUILD_HEADER = 'x-pa-build';        // on every HTML answer: the build it was made by (== web/sw.js BUILD_HEADER, test pins)
const MB = 1024 * 1024;

// Cache-first reads (docs/adr/0060), phase P1. ON values; 0 / false is today's behaviour (the switch off).
// The shell's ONE reader of these keys is web/cache-first.js (CF_OFF); test/cache-first.test.mjs pins its key list to this one.
// shell_timeout_ms: how long the worker waits for the node before the cache of the SAME build answers the shell.
//   2000 GUESSED: the plan's 1.5 to 2 s, the high end so a fast link always wins (the shell took 35 to 40 ms on a
//   fast loopback link, measured 2026-12-15 on the Mac mini).
// read_timeout_ms: the limit on a read with no device copy, until its answer starts. 10000 GUESSED; it MUST stay
//   below the notes app's own 20 s read deadline (LOAD_TIMEOUT_MS; a test pins it), so the app never gives up first and leaves the shell's request running.
// persist_storage: ask the browser once per load to keep this origin's storage (home-screen app only).
// boot_last_app_first (P2): the last app opens before the boot's loaders, on the srcdoc route while the route probe is
//   undecided or the device is offline (web/boot-first.js, web/sw-client.js).
// bible_verses_first (P3): the Bible draws the chapter's text (the worker's cache-first copy) before its verse notes
//   arrive; the verses stay locked for notes and ink until they do (web/bible-first.inline.html).
// journal_preview (P4): the Journal shows this device's copy of its index and last note at launch, read-only, while
//   the node is read behind it (web/note-launch.inline.html).
// data_etag (P5): GET /api/data answers an ETag (the hash of the bytes it sends) and a 304 to a matching If-None-Match;
//   the shell sends the tag of its warm copy (lib/data-etag.mjs, web/offline-client.js). Read per request by the node.
// bible_loading_ms: on a chapter load the Bible shows its "加载中… · Loading…" line only when the text is not there by
//   then, so a chapter from this device's cache never flashes it and a real miss still says Loading. 400 GUESSED, not
//   measured as a threshold: a cached chapter change drew its verses in 3-18 ms (measured 2026-12-20, both engines, test machine), so 400
//   leaves room for a busy iPad; a blank of 0.4 s is shorter than a reader reads as stuck. 0 = the line at once (before).
// The apps' own read deadline (LOAD_TIMEOUT_MS in the notes and Bible apps; test/cache-first.test.mjs pins all three).
// The order the limits MUST keep: shell_timeout_ms < read_timeout_ms < APP_READ_DEADLINE_MS (0 = that limit off).
export const APP_READ_DEADLINE_MS = 20000;
// auto_update (docs/adr/0068): the off switch of the automatic update reload, which happens ONLY at launch or on a return
//   to the page, with no input since, nothing unsaved and a /api/build answer in hand (web/update.js autoReloadWhy).
//   false: a newer build only ever shows the "Update ready" line. Read at use time by the shell.
// update_poll_ms: how often an open, visible page asks the node for its build; the poll only ever shows the line.
//   120000 (2 min) GUESSED, not measured: soon enough that a deploy is offered within minutes, one small GET per page.
//   0 = PAUpdate's own 15 min (web/update.js UPDATE_POLL_MS). Below UPDATE_POLL_MIN_MS is refused (no hammering).
// update_ready_ms (ADR 0068 F1): before a reload by itself the worker reads the node's new shell whole, within this; past
//   it there is no reload, only the line. 5000 GUESSED, not measured: a shell is a few hundred KB; a link slower than that
//   would leave the reader waiting on a cover anyway. 0 = PAUpdate's own (web/update.js UPDATE_READY_MS).
// update_commit_ms: from the last check the page is covered ("更新中… · Updating…") until the new page replaces it; past
//   this the navigation is stopped, the cover goes and the line shows. 3000 GUESSED: the shell is already in the worker's
//   memory, so the new page commits in well under a second (test/stale-build-e2e.test.mjs logs it). 0 = PAUpdate's own.
export const UPDATE_POLL_MIN_MS = 1000;
export const CACHE_FIRST_DEFAULTS = Object.freeze({ shell_timeout_ms: 2000, read_timeout_ms: 10000, persist_storage: true, boot_last_app_first: true, bible_verses_first: true, journal_preview: true, data_etag: true, auto_update: true, update_poll_ms: 120000, update_ready_ms: 5000, update_commit_ms: 3000, bible_loading_ms: 400 });

// Defaults, merged under config.offline at load (lib/config.mjs) — read at use time by the route.
// bible_cap_bytes: measured 2026-11-11 on the corpus as served — 1,189 chapters, 7,850,756 JSON
// bytes (3.8 MB gzipped), largest chapter 27,844 bytes; the plan's 20 MB cap leaves room for growth.
export const OFFLINE_DEFAULTS = Object.freeze({
  apps: Object.freeze(['notes', 'bible']),   // the app pages prefetched into the bundle
  bible_cap_bytes: 20 * MB,                   // the prefetch stops past this many chapter bytes
  bible_prefetch: true,
  warm_files: 40,                             // files kept readable offline per device (the warm set, §2); the queue is never capped
  // attach_files: pictures kept on a device for offline opens (web/offline-attach.js: stationery, photos on note pages).
  // 60 GUESSED: a phone photo is ~0.3 to 1 MB as a data: URL, so at most ~60 MB; enough for the notes in the warm set.
  attach_files: 60,
  // Local-first save (docs/adr/0056, web/local-save.js), read by the shell at boot and on each return to the page.
  // sync_ms: the owner asked for "every 5-10 s, like Google Keep"; 5 s is the low end, so at most 5 s of ink waits on the device.
  // sync_batch_bytes: pages per request; GUESSED at half the demo's save_max_mb (2 MB) so a first upload of a big note always fits.
  // sync_timeout_ms: one request's deadline (R19); GUESSED: a 1 MB batch on a slow phone link is a few seconds.
  sync_ms: 5000,
  sync_batch_bytes: MB,
  sync_timeout_ms: 20000,
  // tombstone_days: how long an erased stroke's id is kept on the node (docs/adr/0057); why 400: TOMBSTONE_KEEP_DAYS.
  tombstone_days: TOMBSTONE_KEEP_DAYS,
  // text_copy: typed text changed on two devices keeps one on the page and the other on a Conflict copy page right
  // after it (docs/adr/0065); false: the two texts are joined paragraph by paragraph (ADR 0057). Read at each save.
  text_copy: true,
  ...CACHE_FIRST_DEFAULTS,
});

export function offlineSettings(raw) {
  const o = { ...OFFLINE_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  if (!Array.isArray(o.apps) || o.apps.some((a) => typeof a !== 'string' || !/^[a-z0-9_-]+$/.test(a))) throw new Error('offline.apps must be a list of app slugs');
  const cap = Number(o.bible_cap_bytes);
  if (!Number.isFinite(cap) || cap <= 0) throw new Error('offline.bible_cap_bytes must be a positive number of bytes');
  const warm = Number(o.warm_files);
  if (!Number.isInteger(warm) || warm <= 0) throw new Error('offline.warm_files must be a positive whole number of files');
  const pos = (k) => { const n = Number(o[k]); if (!Number.isInteger(n) || n <= 0) throw new Error(`offline.${k} must be a positive whole number`); return n; };
  // The time limits allow 0 (the switch off), so they cannot use pos().
  const ms = (k) => { const n = Number(o[k]); if (!Number.isInteger(n) || n < 0) throw new Error(`offline.${k} must be a whole number of ms, 0 or more`); return n; };
  // The order is checked here, at config read: a read limit at or past the app's deadline lets the app give up first
  // and leaves the worker's request running (nightly review 2026-12-16).
  const shellMs = ms('shell_timeout_ms'), readMs = ms('read_timeout_ms');
  if (readMs >= APP_READ_DEADLINE_MS || shellMs >= APP_READ_DEADLINE_MS) throw new Error(`offline.shell_timeout_ms and offline.read_timeout_ms must stay below the apps' ${APP_READ_DEADLINE_MS} ms read deadline`);
  if (shellMs && readMs && shellMs >= readMs) throw new Error('offline.shell_timeout_ms must be below offline.read_timeout_ms');
  for (const k of ['persist_storage', 'boot_last_app_first', 'bible_verses_first', 'journal_preview', 'data_etag', 'text_copy', 'auto_update']) if (typeof o[k] !== 'boolean') throw new Error(`offline.${k} must be true or false`);
  const pollMs = ms('update_poll_ms');
  if (pollMs && pollMs < UPDATE_POLL_MIN_MS) throw new Error(`offline.update_poll_ms must be 0 or at least ${UPDATE_POLL_MIN_MS} ms`);
  return { apps: [...o.apps], bible_cap_bytes: cap, bible_prefetch: o.bible_prefetch !== false, warm_files: warm,
    attach_files: pos('attach_files'), sync_ms: pos('sync_ms'), sync_batch_bytes: pos('sync_batch_bytes'), sync_timeout_ms: pos('sync_timeout_ms'), tombstone_days: pos('tombstone_days'),
    shell_timeout_ms: shellMs, read_timeout_ms: readMs, persist_storage: o.persist_storage, boot_last_app_first: o.boot_last_app_first, bible_verses_first: o.bible_verses_first, journal_preview: o.journal_preview, data_etag: o.data_etag, text_copy: o.text_copy,
    auto_update: o.auto_update, update_poll_ms: pollMs, update_ready_ms: ms('update_ready_ms'), update_commit_ms: ms('update_commit_ms'), bible_loading_ms: ms('bible_loading_ms') };
}

// The configured app pages THIS user can open (F4-4): their own copy first, else the family shelf's.
// A slug they have neither of is left out — it was prefetched anyway and answered 404 on every load.
// → { apps: [own slugs], shelf_apps: [shelf slugs] }; the shell fetches /app/<uid>/… and /app/shared/….
export function offlineAppsFor(apps, ownAppsDir, shelfDir) {
  const has = (dir, slug) => !!dir && fs.existsSync(path.join(dir, slug, 'index.html'));
  const own = apps.filter((s) => has(ownAppsDir, s));
  return { apps: own, shelf_apps: apps.filter((s) => !own.includes(s) && has(shelfDir, s)) };
}

// Chapters per book, from the corpus on disk (the English side; getChapter refuses a chapter the
// English side lacks). Empty when the corpus is absent — the shell prefetches nothing then.
export function bibleIndex(dataDir) {
  return BOOK_IDS.map((id) => {
    try { return fs.readdirSync(path.join(dataDir, TRANSLATIONS.en, id)).filter((f) => /^\d+\.json$/.test(f)).length; }
    catch { return 0; } // no corpus here (a fresh clone, a test root): nothing to prefetch, nothing to cache
  });
}

// The policy every /app/ page is served with (web.mjs): an opaque origin with no network.
export const APP_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'";

// The srcdoc route (shell, web/sw-client.js) loads an app page without an HTTP response, so the
// CSP header never reaches it. The same policy travels INSIDE the page as a meta tag; the
// directives a meta CSP cannot carry (sandbox — the iframe attribute supplies it; frame-ancestors)
// are dropped rather than left to raise a console warning on every open.
export function cspMetaTag(headerValue) {
  const rules = String(headerValue || '').split(';').map((s) => s.trim()).filter((d) => d && !/^(sandbox|frame-ancestors)\b/.test(d));
  return rules.length ? `<meta http-equiv="Content-Security-Policy" content="${rules.join('; ')}">` : '';
}
// Right after the first of <head>, <html>, <!doctype> the page has: a tag ahead of the doctype
// puts the page in quirks mode (test/two-tap, store: a synthetic page with no <head>).
// A tag's end is the first `>` OUTSIDE quotes, and `<header>` is not `<head>` (gpt-review).
const TAG_REST = String.raw`(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>`;
const CSP_ANCHORS = [new RegExp('<head' + TAG_REST, 'i'), new RegExp('<html' + TAG_REST, 'i'), /<!doctype[^>]*>/i];
// Anchors are looked for with comments and <script>/<style> bodies blanked (same length, so an
// index is an index into the page): a `<head>` inside a comment must not swallow the policy. If any
// other tag comes before the anchor, the policy goes first: quirks mode beats an unguarded script.
const blank = (s) => s.replace(/<!--[\s\S]*?(?:-->|$)|(<(script|style)\b[^>]*>)[\s\S]*?(?=<\/\2\s*>|$)/gi, (m, open) => (open || '') + ' '.repeat(m.length - (open || '').length));
const PREFIX_OK = new RegExp(String.raw`^(?:\s|<!doctype[^>]*>|<html${TAG_REST}|<head${TAG_REST})*$`, 'i');
export const withCspMeta = (html, headerValue) => {
  const tag = cspMetaTag(headerValue);
  if (!tag) return html;
  const b = blank(html);
  const m = CSP_ANCHORS.map((re) => b.match(re)).find(Boolean);
  if (!m) return tag + html;
  const end = m.index + m[0].length;
  if (!PREFIX_OK.test(b.slice(0, end).replace(/ {2,}/g, ' '))) return tag + html;
  return html.slice(0, end) + tag + html.slice(end);
};
