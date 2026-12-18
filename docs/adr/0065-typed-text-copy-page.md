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
   version, and its history gains the other text's version (the node decided that version's fate: it is on the copy).
   So the same version sent again, by a device still showing it that only drew ink or by a retried save whose answer
   was lost, is OLDER than the page and makes no copy; without it a deleted copy came back from such a save (review
   round 1). Both orders of one merge give the same page.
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
   on its page. Its next save shares the copy's line and holds none of the versions the page made that the copy lacks
   (a device that read the page since holds one), so it is put on THAT copy page (of several such copies, the one
   whose line it is furthest along), on top of it or as a conflict of the copy if someone edited the copy meanwhile.
   The page keeps its text and takes the device's version into its history (a retry of that save is older than the
   page), and the device's ink still joins the page. One copy per losing line of edits, however long the
   device types.
8. **Identical text never makes a second copy**: no copy is made when a copy of this page already holds the same
   text. (Round 1 removed the rule "the sender had the id in its base": no test could tell it from its absence, and a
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
    after the nearest page before it on the node (other node-only pages still go to the end, as before). A copy page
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
- A device on the page's text from BEFORE a copy was made (it read nothing since) that types is put on that copy's
  line (7), not on a copy of the page: nothing is lost, the page it lands next to is the older copy.
- A merged page (ink or text) is stored in merge key order, not PANote's; after a device opens it, its next save
  sends PANote's order. Harmless for content; pre-existing from ADR 0057.
