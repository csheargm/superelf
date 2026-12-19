# ADR 0065: Continuous pages in the landscape two-page spread

Date: 2026-12-18 · Status: accepted (owner: "copy page, continuous pages"; step 1, the page numbering; step 2, the first stroke kept as data) · Builds on the
spread (web/note-spread), its press on the facing page (web/note-spread-press) and the cross-day move (docs/adr/0064).

## Context

The Journal's landscape spread paired pages inside each day: every day began on the LEFT. With the Continuous book on,
the slot past a day's last page showed the next day's first page; a press there opened that day with a slide, and the
day jumped from the right to the left. The owner reads the year as one notebook: a page should keep its side.

## Decision

1. **The rule.** Number the year's pages as one book, oldest day first. A day's first page sits on the side given by
   the count of notebook pages before it: an even count puts it on the left, an odd count on the right. A day with no
   page count in the index counts as one page. In the code: `off` = parity of the pages before the open day; page `i`
   of that day sits on side `(i + off) % 2`. With `off` 0 the old pairing is unchanged.
2. **One file, one accessor (R3).** web/note-spread-side.inline.html (`PANoteSpreadSide`) holds every pairing rule
   (`sideOf`, `pairOf`, `stepOf`, `labelOf`, `slotOf`, `offsetOf`, `carry`) and `track()`, the one accessor that gives
   the open day's `off`. web/note-spread, note-ui and the cross-page move read the side only through it.
3. **Where `off` comes from.** It is fixed per open note and read once. A turn to the day beside CARRIES it (forward:
   `off + pages of the day left`; back: `off - pages of the day arrived at`), so a day turned to always lands on the
   side its page was shown on, even when the index's counts are stale. Any other open (the list, search, a link) counts
   it afresh from the host's index (`PAYearBook.pagesBefore`, `edge.place()`). No Continuous book (or a host without
   it): `off` 0.
4. **The seam turn.** When the spread's side in the turn direction already shows the neighbour day's page, a turn
   (button or swipe) opens that day IN PLACE (`edgeGo` held `{still, cont}`: no slide) and then turns on from it, so no
   spread is shown twice and none is skipped.
5. **A press on the neighbour day's page** (the next day's first page, or the day before's last page beside a day that
   starts on the right) opens that day in place, its page where it was painted, the tool kept. Text: the press only
   opens the day; a one-time hint (Text mode only) says the next press places the caret. Eraser, select (lasso) and the
   other tools: the press only opens the day.
   **Today's blank page** (past the year's last day; never stored until written on, no copy, no entry) is such a day too
   (review round 2, 2026-12-18): when the year's pages before today are odd, the last day starts on the left and today's
   page is painted on its right, on that day's paper (the paper the blank page opens with). A press or › opens it in
   place. It used to be the empty sheet there: › slid and showed the last day's page in two spreads in a row, and a press
   added a page to the last day. This holds when the last day is itself dated today: the book's › already opened a new
   blank page past it, so the press now does the same. No cross-page move goes into today's blank page (the drop stays).
6. **Step 2: a Draw stroke there is kept as DATA** (pen, marker, highlighter; a pen, a mouse, or a finger where Draw lets a
   finger draw: finger drawing on and no pen down). It is drawn live on a see-through layer above the picture; at the
   lift it becomes a stored stroke (a fresh stable `id`, points in fractions of the page width) and goes at once to the
   held-ink path of ADR 0057 for THAT day's page: `opts.onHeldInk(pages, entryId)` → the host's `heldAdd` for that day's
   file → the shell's pending adds (`ink-add`, one record per stroke on this device). Once the day is live, `joinInk`
   puts the strokes on its page in memory, in order, as one undo step, each by id (one the read already joined from the
   pending adds is not added twice). Strokes begun on the picture while the day opens are kept the same way, in order.
   No pointer event is replayed. A second finger (a pinch), a cancelled finger, or a finger while a pen stroke is down
   there (the palm) keeps no ink; nor does the pinch's second finger, which reaches the picture's own handler too.
   A pen stroke on the picture is the pad's pen until its lift (`penId`, `c.penDown`): a palm on the live page draws
   nothing, on this day or on that day once it is open.
   - The day the strokes join is the note live when the open answered true, not the picture's notebook id: an entry
     saved before notebook ids gets a fresh id at each read, and today's blank page has none (review round 2).
   - The outgoing day's save still finishes before the next day opens (unchanged `edgeGo` → `edge.go`, which waits for
     `pad.flush()`). The stroke's record is a write to this device's store, not a note save; its upload rides the
     shell's one-at-a-time sync (rows first, then pending adds), so no two note saves run at once.
   - The day does not open, the tab reloads, the device is offline: the same rule as held ink today. The record stays on
     this device and is sent when the node is reachable; the node joins it unless the page holds its id or a tombstone
     for it; a page gone on the node is made again with it; a note not on the node yet keeps it until its first sync;
     a note deleted on the node drops it (it was deleted on purpose). A read of that day joins pending adds, so it shows
     before the node has it. If the open fails or takes over `KEEP_MS` (20 s, guessed) the layer goes with a true word:
     "那一天还没有打开；这一笔已存在本机，打开那一天时会出现（那一天若已在别处删除则不保留）· That day has not opened;
     the stroke is kept on this device and shows when that day opens (not if that day was deleted elsewhere)". A host
     with no store for it (no `onHeldInk`, a page without an id) keeps it in memory only, and a failed open drops it
     with "这一笔没有记下……please write it again".
   - Order: the in-memory join and the pad's save keep the drawing order. Through the pending adds alone (the day never
     opened here) the node joins them in the order of their ids, which start with the time in ms (`imNewId`); that
     prefix wraps every ~16.8 hours, so two strokes made across that instant could be joined swapped (read in the code).

## Unchanged (read in the code)

- Portrait and narrow screens: the spread is active only when the stage is landscape and a page is at least
  `MIN_PAGE_PX` wide; a phone in landscape stays one page.
- One page zoomed (focused) and the scroll view: no spread, so no offset.
- The Bible note: the spread attaches only for a host passing `opts.book` (the Journal).
- Continuous book off: `edge.place()` is null, `off` 0, the old pairing.

## Limits

- ‹ on the year's first spread when its second page is live only makes the first page live (same spread).
- Until the next day's copy is read, the slot past the last page shows the empty sheet; the seam turn then cannot
  open in place, and the plain turn runs. Today's blank page needs no copy, so this never applies to it.
- The day before's page is no target for the cross-page move (it moves forward only, ADR 0064).
- A day reached by a turn keeps its carried side even if the index disagrees; reopening it from the list uses the index.
- The eraser and the lasso on the neighbour day's picture only open the day (no erase, no selection there).

## Consequences

Tests: test/note-spread-side.test.mjs (the rule, missing counts, carry, seam steps), test/note-spread-continuous-e2e
(days of 1, 2 and 3 pages, both engines: page boxes before and after the press, no slide, the kept stroke, the mirrored
press on the day before, three days turned with buttons and swipes, labels). The spread suites that assumed
"every day starts on the left" were updated to the rule. Step 2: test/note-spread-press.test.mjs (the kept strokes as data,
in order, the words, the finger rules) and test/note-spread-firststroke-e2e.test.mjs (both engines, on disk: once where
pressed, two fast strokes in order, a reload, offline with the tab closed, a stroke crossing onto the live page, the
next day deleted elsewhere). Review round 2: test/note-spread-today-e2e.test.mjs (both engines: › and a swipe from the
year's last day open today's blank page in place with no slide, motion watched by every style change; a stroke there is
on today's page; Text and Select only open it; a text-only entry saved before ids keeps the first stroke; a palm under a
pen stroke from the picture draws nothing). The facing-edit sweep now ends on a last day that fills its spread, and its
sibling suite seeds last year's days, so its empty sheet (past the end of that year's book) is still the slot it tests.
