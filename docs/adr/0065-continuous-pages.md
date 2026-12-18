# ADR 0065: Continuous pages in the landscape two-page spread

Date: 2026-12-18 · Status: accepted (owner: "copy page, continuous pages"; step 1, the page numbering) · Builds on the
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
   starts on the right) opens that day in place, its page where it was painted, the tool kept. Draw (pen, marker,
   highlighter; pen or mouse): the press's own stroke is recorded over the picture until the lift and then added ONCE
   on that day and page through the pad's own stroke code (`strokeOn`); no pointer event is replayed. If the day does
   not open, the stroke is dropped and the user is told (R5; `KEEP_MS` 20 s backstop, guessed). Text: the press only
   opens the day; a one-time hint (Text mode only) says the next press places the caret.

## Unchanged (read in the code)

- Portrait and narrow screens: the spread is active only when the stage is landscape and a page is at least
  `MIN_PAGE_PX` wide; a phone in landscape stays one page.
- One page zoomed (focused) and the scroll view: no spread, so no offset.
- The Bible note: the spread attaches only for a host passing `opts.book` (the Journal).
- Continuous book off: `edge.place()` is null, `off` 0, the old pairing.

## Limits

- ‹ on the year's first spread when its second page is live only makes the first page live (same spread).
- Until the next day's copy is read, the slot past the last page shows the empty sheet; the seam turn then cannot
  open in place, and the plain turn runs.
- The day before's page is no target for the cross-page move (it moves forward only, ADR 0064).
- A day reached by a turn keeps its carried side even if the index disagrees; reopening it from the list uses the index.

## Consequences

Tests: test/note-spread-side.test.mjs (the rule, missing counts, carry, seam steps), test/note-spread-continuous-e2e
(days of 1, 2 and 3 pages, both engines: page boxes before and after the press, no slide, the kept stroke, the mirrored
press on the day before, three days turned with buttons and swipes, labels). The spread suites that assumed
"every day starts on the left" were updated to the rule.
