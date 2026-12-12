# ADR 0056: Local-first save, synced by pages

Date: 2026-12-11 · Status: accepted

## Context

Every autosave serialized, gzipped and uploaded the WHOLE note (held while the pen is active, at
most 5 s). The owner's live Journal note reached 5.4 MB per upload (audit `save-data-large`,
2026-12-10), the cap was 16 MB ("笔记过大 · Note too large"), and while writing a lot the iPad showed
a red "server error" now and then. The node's audit log holds no `save-data-failed` and no 413 for
those days, so the failures were in transit: a 5 MB body on a phone link, under a 20 s deadline,
repeated every few seconds. The owner asked: save locally, sync every 5 to 10 s, like Google Keep.

The 2026-09-02 per-page attempt was reverted because two files of one note had no transaction and
no single writer (lib/appdata.mjs growth note). This design answers that note.

## Decision

1. **The shell keeps the notebook first** (`web/local-save.js`, IndexedDB `pa-local-save`). Apps are
   unchanged: they still send one whole notebook to the broker, which answers `{ok:true,local:true}`
   after the device has it. Only JSON with a `pages` array goes this way; anything else (indexes,
   tombstones, settings) keeps the whole-file `save-data` path, after the slug's notebooks.
2. **Sync every `offline.sync_ms`** (5000, config read from the node at boot and on each return), on
   pagehide and on hidden; before a node read of the notes (search, summary). One row per tab and
   path; one sync at a time per tab; rows of a closed or crashed tab are synced by the next tab.
3. **Pages on the node** (`lib/page-store.mjs`): each page is an immutable file named by its SHA-256
   under `<dir>/.ps/<name>/`; the note's own file becomes a small skeleton of refs. Pages are written
   first, the skeleton last through `saveAppData` (tmp+rename, rolling `.bak`): the skeleton IS the
   commit, so a note is never half old and half new. An old whole note reads as before and is split
   on its first page commit. `GET /api/data` and note search serve the assembled note.
4. **Delta**: the shell sends only pages whose hash the node does not hold (409 `missing_pages`
   names any it lacks), in batches under `offline.sync_batch_bytes`, so no single request nears a cap.
5. **Packing v1**: a stroke's points are stored as base-36 deltas of round4/round4/round2 integers,
   only when the round trip is byte-equal; a plain stroke reads unchanged.
6. **Per-page last-writer-wins**: the node keeps its current version of every page the sender did not
   change since its base; two tabs on two pages both keep their work.
7. **Calm errors**: the note is safe on the device, so a network, timeout or 5xx failure retries
   quietly; only after 60 s of failing does the line say "未同步，已保存在本机 · Not synced yet, saved
   on this device". A refusal no retry fixes is said at once with what to do.
8. The demo node gates `/api/save-pages` exactly as `/api/save-data` (size cap, lock, disk quota).

## Consequences

- Measured (test/local-save.test.mjs, 40-page note, one stroke added): whole-note save-data 948,066
  B per save before; 17,983 B per sync after (one page plus the skeleton).
- A note larger than 16 MB saves; a single page over the batch is still one request.
- Up to `sync_ms` of ink exists only on the device; clearing the browser's data in that window loses it.
- An older shell still writing whole files stays correct: a whole write replaces the skeleton and
  the collector removes unreferenced pages after a 10-minute grace.

## Boot (v5.62.2)

v5.62.x made every note read wait on a page sync of that note (cross-tab lock, whole-store scan, up to the
20 s sync deadline). With unsynced ink on the device and a slow node, the first note waited on the sync.
Now a read takes only this note's rows by key prefix and never waits on a sync; the boot sync runs on idle
after the first paint. test/boot-time-e2e.test.mjs pins boot against v5.61.1 (median 348-371 ms Chromium,
500-603 ms WebKit; recipe in the file header).
