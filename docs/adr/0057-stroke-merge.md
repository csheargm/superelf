# ADR 0057: Stroke-by-stroke merge, so no edit is lost

Date: 2026-12-12 · Status: accepted

## Context

ADR 0056 syncs a note by pages, and the node merged per page with the last writer winning: two tabs or two
devices editing ONE page kept only the later page. v5.63.7 added "instant open": strokes written on a copy shown
before the node's read landed were "held" in `held-ink.json` and merged into the fresh copy. The follow-up branch
`fix/held-ink-records` (never merged) kept them as per-stroke records with receipts; ten GPT review rounds kept
finding ways to lose or resurrect ink (replay after erase, receipt eviction, a second device re-importing, undo
dropping merged ink, identical dots collapsing, a moved stroke put back). Every case came from one root: strokes had
no identity, so no part of the system could tell "the same stroke again" from "a new stroke", or "erased" from
"not seen yet". The owner asked for one goal: no edit is ever lost.

## Decision

1. **Every stroke and image has a stable `id`** (`web/ink-merge.js`, one file for the shell, PANote and the node,
   R3). New items get a random id when made. An old item gets a content id (`L<hash>.<n>`, n counting identical
   items on the page) when a page is read, so two devices give the same old stroke the same id.
2. **Deletes are tombstones**: an erase, a delete, a cut, and the old place of a moved, resized or cropped item
   write `page.del[id] = day`. A move is a delete + an add under a new id, so an item never changes under its id.
3. **The merge** of two copies of a page: every item of either copy whose id has no tombstone in either (delete
   wins over any later add of the same id), and both tombstone sets. Text (`pageHtml`, one flowing document per
   page) carries a version `hv` and history `hh`: a copy whose history holds the other's version wins; two edits
   from one version keep the newer and add the other's paragraphs that it lacks (never lost, at worst shown twice).
   The merge is commutative and idempotent.
4. **Where it runs**: `psMerge` (web/page-store.js) still keeps the node's page when the sender did not change it
   since its base; when BOTH changed it since the base, `lib/page-store.mjs` reads the two pages, merges them and
   stores the result as a new immutable page. A sender with no base keeps the node's other pages (it deleted none).
   The save still sends whole changed pages (only those the node lacks, ADR 0056); the adds and deletes are the
   page's items and its tombstones, so no separate diff log can be lost or replayed out of order. This is a
   state-based merge rather than a list of operations: chosen because it needs no ordering, no receipts and no
   per-device log, the three things the parked branch kept getting wrong.
5. **Tombstone lifetime**: `offline.tombstone_days` (400, `TOMBSTONE_KEEP_DAYS`), read at each save. A tombstone
   past it is dropped only when no copy on the node still holds the id. A device offline longer than that could
   bring back a stroke erased elsewhere meanwhile; accepted (a year offline), and an id costs about 20 bytes.
6. **Held ink = pending adds**: a stroke written on a shown copy goes, with its id, to the shell's IndexedDB store
   `adds` (one record per stroke, written once, never rewritten; broker kind `ink-add`) and is sent as
   `POST /api/save-pages {path, adds:{pageId:[stroke]}}`. The node joins each unless its page holds the id or a
   tombstone for it; a page gone on the node is made again with that ink. A read of the note joins the pending adds
   too, so a switch or a reload shows them. The `held-ink.json` drain, receipts and per-note settle are removed.
7. **Undo by ids**: undo and redo compare the snapshot with the page by id. An item the snapshot lacks is removed
   (tombstoned) only when this pad made it; an item only the snapshot has comes back (under a new id when its old
   one is tombstoned); ink another tab or device added stays. Never a whole-page restore.
8. **Legacy held ink**: the first read or save of a note whose folder holds a v5.63.7 `held-ink.json` imports it
   once as pending adds with content ids (a stroke that release already merged gets the same id, so it is not
   doubled; one erased since stays erased), writes `held-ink.imported.json` as the record, audits
   `held-ink-imported`, and removes the old file.
9. **Unchanged**: the demo save cap and gates (the adds ride the same route), every request's deadline
   (`sync_timeout_ms`), the calm error line (only after 60 s of failing, or a refusal no retry fixes).

## Consequences

- Two tabs or two devices on one page keep both sets of strokes, pictures and typed paragraphs; an erase holds.
  Proven by test/note-merge-e2e.test.mjs (two browser contexts; online, and offline-then-synced) with a control
  that fails with the merge switched off; the ten GPT-found cases are pinned in test/ink-merge.test.mjs.
- An old note gains ids the first time a device saves a page of it; OCR is not re-run for that (note-index's
  ink hash ignores ids).
- Known limits: an older shell still open during the upgrade erases without tombstones, so a merge can bring such a
  stroke back once; a v5.63.7 held stroke pixel-identical to one already on its page counts as that stroke (policy
  kept from v5.63.7); concurrent typing in one paragraph on two devices keeps both versions of the paragraph.
