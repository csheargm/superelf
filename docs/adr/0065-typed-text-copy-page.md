# ADR 0065: Typed text changed on two devices: one stays, the other gets a copy page

Date: 2026-12-18 · Status: accepted (owner word "copy page"). Replaces an earlier, never merged draft that asked
"Keep this one / Keep both" and kept (id, text) tombstones and answer state; review lost a typed text in five rounds.

## Context

ADR 0057 merges a page that two devices changed since their common base: strokes and photos by id, and typed text
(`pageHtml`, with its version `hv` and history `hh`) by joining the paragraphs of two concurrent edits. A join puts
two versions of a paragraph next to each other, and an edit made on one device can come back from the other. The
owner chose the simplest rule that never loses a typed text: no question, no answer state, no tombstones.

This is the P6 ADR that ADR 0060 section 3 asks for. What merges by itself: ink strokes and photos (by id, ADR 0057).
What two devices both changed in typed text: no choice is asked (the owner replaced "the user chooses" with the copy
page, 2026-12-18); the user deletes the page they do not want. Typed text on a cached copy stays locked (see
"Editing on the cached copy" below).

## Decision

1. **Where.** Only the node merges two copies of a page (`lib/page-store.mjs` commitPages → `psMerge`); devices send
   their pages with their base and read the node's result. So every device sees one result: the node's.
2. **"Changed on two devices" is detected with what main already stores.** Page level: `psMerge` already merges a
   page only when the sender changed it since its base AND the node changed it since that base. Text level: the
   text versions `hv` and `hh` (ADR 0057). A text whose history holds the other's version is newer and wins, as
   before; the same text twice is one text, as before. Only when neither descends from the other are they concurrent.
3. **Which text stays.** The one whose text hash (imHash) is larger; equal hashes: the larger string. It keeps its own
   version and history, and gains SETTLED marks (`'~' + version`, web/ink-merge.js `IM_SETTLED`): the other text's
   version, that text's own ancestors the page does not descend from, and the marks the other text already carried
   (the node decided those versions' fate: they are on copies). A settled mark is NOT an ancestor. So the same version
   sent again, by a device still showing it that only drew ink or by a retried save whose answer was lost, is OLDER
   than the page and makes no copy, also after the page loses a later conflict (review round 2, B2 and GPT #3: the
   winner had taken only the loser's version and forgot the rest). A device that typed on the page that stayed carries
   the marks only, so it never reads as a device that typed on the copy (round 2 B3: a version the page had taken in,
   read as an ancestor, let an unrelated edit replace a copy's text). Both orders of one merge give the same page.
4. **The other text** goes on a new page, placed right after the page, whose text is a title line
   `<div><b>冲突副本 · Conflict copy</b></div>` (the ONE title: web/offline-merge.js `OFF_CONFLICT_TITLE`) followed by
   the text, with that text's version and history. Ink and photos stay on the page (merged by id, as before). The title
   is added once: a copy of a copy, whose text already starts with it, does not get a second one.
5. **The copy page's id** is `'cc' + imHash(page id) + '.' + imHash(page id + '|' + text)`: the same conflict gives the
   same id, so a repeat (a second sync of the same rows) changes nothing. When that id is already held by another page
   (that copy edited since, or a page the sender sends), the copy takes the next alternate id
   (`imHash(page id + '|' + text + '|' + version + '|' + k)`, up to `CP_ALT_MAX`); a held id never means "already kept".
6. **Its shape** is exactly what PANote keeps of a page, in PANote's order (id, created, updated, strokes, pageHtml,
   images, hv, hh). A device that opens the note and saves it untouched sends the copy back byte for byte. (An extra
   field made every device's copy look edited, and a deleted copy came back; found by the e2e, pinned by a unit test.)
7. **A device still showing the text that went to the copy** (it saved, but has not read the note since) keeps typing
   on its page. Its next save holds, as an ANCESTOR, a version the page holds as SETTLED; so it is put on the copy
   whose line holds that version (of several, the one whose line it is furthest along), on top of it or as a conflict
   of the copy if someone edited the copy meanwhile. Only the device's ancestors go to the copy, never the page's
   settled marks it carries (one of them can name the copy's own version and would replace it; fuzz seed 31). Routing
   reads the two pages only, never the sender's base page, which the node collects 10 minutes after nothing names it
   (round 2 GPT #5: a pad left open made one new copy per collection). The page keeps its text and settles the device's
   version (a retry of that save is older than the page), and the device's ink still joins the page. One copy per
   losing line of edits, however long the device types.
7a. **Three-way text.** A sender whose page text is still its base page's text (same version: it only drew ink since)
   typed nothing, so the node's text stands. The base version comes from the base page on the node, else from the
   sender: web/local-save.js sends `bhv` ({array: {page id: version}}) beside its base hashes, since a pad left open
   outlives the node's 10-minute page collection. Without it, a page deleted and brought back by a device that never
   saw the copy lost its settled marks, and a stale device's ink-only save put the deleted copy's text back on the page
   (round 2 B1). An older shell that sends no `bhv` falls back to the two-way merge after a collection.
8. **Identical text never makes a second copy**: no copy is made when a copy of this page already holds the same
   text AND this same save leaves that copy as it is (round 2 GPT #1: a save that put the copy's text back on the page
   and deleted or rewrote the copy dropped that text). (Round 1 removed the rule "the sender had the id in its base": no test could tell it from its absence, and a
   text that is concurrent again must be kept, not dropped.)
9. **A copy page edited on two devices** is merged like any page: a copy of the copy, with the copy's id as source,
   right after it. Each level needs a new concurrent edit, so copies stay bounded by edits (the fuzz asserts
   copies <= typed edits). `CP_DEPTH_MAX` (3) bounds how deep one merge follows that chain.
10. **Deleting a copy page** is the ordinary page delete: the sender's base names the page and its pages do not, so
    the node drops it (`psMerge`, unchanged). Nothing new is stored. It does not come back from another device that
    still shows it, because that device sends it back unchanged (6), nor from a device still showing the text on the
    page (3). It comes back only if another device EDITED that copy page without having seen the delete (an edit wins
    over a delete, as for every page; a retried save carrying such an edit counts too).
11. **Three and four devices**: each concurrent arrival is one pairwise merge at the node: the page keeps one text,
    each other text gets its own copy (or joins its line's copy, 7). Every text is kept once.
12. **Placement**: `psMerge` places a new copy right after its page; a copy the sender does not have yet goes right
    after the nearest page before it on the node (other node-only pages still go to the end, as before). Placement runs
    in passes, so a copy of a copy whose parent is itself being placed waits for it (round 2 BLOCKING 1, B4: it went
    to the end of the note). A copy page
    this sender sent before the page whose merge changed it is decided again against the new version (`PS_REDO_MAX`).
13. **Switch**: `offline.text_copy` (default true), read at each save (web.mjs, lib/offline.mjs). Off: ADR 0057's
    paragraph join.
14. **The tip**: PANote carries web/note-copypage.inline.html: the first time a copy page's title is on screen,
    PATips shows one bilingual tip (中文 first) beside it, dismissed with one tap, stored on the account. Journal and
    Bible note both mount PANote. No buttons, no sheet.

## Invariant and how it is checked

Merge only ADDS typed text: a text any device saved is, after all devices sync, on its page or on a copy page, unless
the user deleted that page or typed it away on a device that had seen it. test/copy-page-fuzz.test.mjs drives the
real psMerge, cpMergeRef and imMergePage with 2, 3 and 4 devices (random typing on any page, ink, page deletes, saves
that keep the device's own copy, reads that show PANote's view, in random order) and asserts that, one text per page,
convergence (every device equals the node; one more round changes nothing) and bounded copies. CONTROL: the same model
with the switch off finds two texts joined on a page. Fixed cases: the old design's seeds 20201384, 9844588,
402159453 (2, 3, 4 devices each) and its GPT 3-device sequence (test/copy-page.test.mjs). Round 1 added retries (a save
sent again with its old base) to the model and the assertion that a deleted copy's text comes back only from a device
holding it on a page the node deleted; its reviewer sequences are fixed cases in test/copy-page-regress.test.mjs.
Round 2's reviewer and GPT sequences, and two seeds found while fixing them, are fixed cases in
test/copy-page-regress2.test.mjs.

## Editing on the cached copy (`offline.edit_on_copy`)

Not on main and not brought over: it stays off. The old branch's two loss paths are (1) typed text held only in the
pad's memory when the copy's read fails, lost if the app closes, and (2) the save guard's shrink floor armed before
the typed text is replayed, refusing a shortening edit. Both are about keeping the text on the device, before any
merge; the copy page closes neither.

## Consequences and known limits

- Which version stays on the page is chosen by hash, not by time: the user's newest typing can be on the copy.
- A device that never reads the note again keeps showing its own text; it sees the copy after its next open.
  There is no live refresh of an open pad after a merge (the old branch's mergedRefresh is not brought over).
- The node is the only merger. A text the node never received (a device whose store fails and whose offline queue
  uses rule A, web/offline-merge.js) still gets rule A's own conflict copy with a random id.
- Text history keeps 50 versions (IM_HIST_MAX): a device more than 50 versions behind looks concurrent and makes a
  copy (nothing lost; one extra page). The same holds for a lost version taken into the page's history (3): past 50
  later versions, a device re-sending it untouched makes a copy again.
- **Not decidable without node memory (proof by two runs).** A save whose answer was lost and is sent again, after
  the page or copy it edited was deleted AND brought back by a device that never saw that save, brings that save's
  text back. Run 1: the first send arrived and the user later deleted its copy. Run 2: the first send never arrived.
  After the revive, the node's pages are byte-equal in both runs (the deleting and reviving saves erased every trace,
  and nothing else is kept: no tombstones, by the owner's choice) and the re-sent request is byte-equal to a first
  send; but run 1 needs the text gone and run 2 needs it kept (nothing deleted it). The merge keeps it: a deleted copy
  can come back, a typed text is never lost. Measured in the review model with retries of the last save only (what
  web/local-save.js sends): 1 of 6000 runs at 3 and 4 devices.
- A device on the page's text from BEFORE a copy was made (it read nothing since) that types is put on that copy's
  line (7), not on a copy of the page: nothing is lost, the page it lands next to is the older copy.
- A merged page (ink or text) is stored in merge key order, not PANote's; after a device opens it, its next save
  sends PANote's order. Harmless for content; pre-existing from ADR 0057.
