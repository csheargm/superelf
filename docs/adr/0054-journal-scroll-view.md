# 0054 — The Journal's scroll view: one live page inside a column of pictures

Date: 2026-12-08 · Status: accepted

## Context

The owner asked for a switch in ⚙ that chooses between flipping pages left / right (the default) and scrolling
up / down, with all pages, then days, in one column and no gap between them. PANote edits exactly ONE page: its
canvases, text layer, palm guard, select, undo and save all assume `cur`. Making every page live would mean one
editor per page, a rewrite of the engine (web/note-ui.inline.html, already 5000 lines, far over budget, R4).

## Decision

- **One live page.** In scroll view the page under the middle of the screen is PANote's normal page. Every other
  page is a picture of itself drawn by `printPage` (the print renderer, so it cannot drift from the screen),
  stacked above and below the live page in the same scroller. When the view settles on another page, that page
  becomes live (`pad.goPage`) in the same spot, so nothing moves. A tap or pen on a picture makes it live first.
- **Days** come through the existing book edge (`opts.edge.go`, PAYearBook): flush first, the read-ahead copy as a
  display-only preview, then the fresh read before any save. The previous day's last page and the next day's
  first page are pictures drawn from the host's read-ahead copies (`AHEAD`). Scroll view turns the book's edges
  on (`PAYearBook.attach({also})`) without showing the book's date line. Nothing in this path is copied.
- **Separators**: a dashed line where pages meet, "2 / 5" at its right; at a day boundary the line carries the
  date ("Wed Dec 9"). The label stays at the right of what is on screen (a phone pans a page wider than itself).
- **Lazy**: pictures within 1.5 screens of the view are painted; the rest wait for the scroll to reach them.
- **Off in scroll view**: `fingerFlipStart` refuses (a finger scrolls), and ‹ › scroll to the page instead of
  running the slide.
- **Where**: web/note-scroll.inline.html (`PANoteScroll`), mounted at `<!--PA_NOTE_SCROLL_UI-->` like the other
  note parts. note-ui gets only hooks (`pad.scroll`, a `scrollView` check in four places). Per device, default
  off: the shell's pref store (`pa_notescroll`), shown in ⚙ through `PANoteDevice.noteScroll`, with a one-time
  bilingual tip.

## Consequences

- A pen-down on a picture makes that page live and the same press starts the stroke there; the page stays live
  until the view moves. A finger on a picture only scrolls (with Allow finger drawing on, a finger inks the live page as in flip view). Presses are refused while a day is opening.
- Delete page deletes the page its first tap armed, or nothing if another page became live meanwhile.
- A picture shows typed text and photos as print does; a photo still decoding shows as print's placeholder until
  the next layout.
- Undo stays per page and is dropped when another page becomes live, as with a flip.
- Splitting note-ui stays a separate refactor session (R8); these hooks are its seam.

## Revision 2026-12-11: native scroll across days (docs/plans/journal-native-scroll.md)

- A finger scrolls the column natively (iPad momentum): in scroll view, while no pen owns the surface and finger
  drawing is off, the stage carries `.pan-native` (touch-action:pan-y) and the touch guards let a non-stylus touch
  through. A pen down removes the class before any handler runs, so a palm that lands while writing meets
  touch-action:none. The manual `scrollTouch` path stays for flip view only.
- The column holds every page of up to two notes above and below (host `near(d)`, d=±1,±2, from PANoteVisits and
  the read-ahead, now ±2 in scroll view). A note not read yet is one sheet of the open note's paper.
- Place is kept by key (day:page) on every relayout, replacing the three special cases. A relayout asked for while
  a pen is down waits for the lift. Canvases are kept across layouts, painted within 2 screens, released beyond.
- Settling on another day opens it one day per step; a pen on another day's picture opens that day, and the next
  press writes (the press cannot be handed on across an async open).

## Revision 2026-12-12: every page takes the pen; the page number is a label (owner plan, iPad v5.66.x)

- Why: the live layer swapped to the middle page each time a swipe settled, and that swap flickered and shifted the
  view; a pinky resting on the lower page made the Pencil on the lower page write nothing (the press was handed on
  from a captured picture to the live page, and that hand-on failed beside a resting touch; reproduced in WebKit).
- Decided: pictures take no press (pointer-events none). An input router (`route`, note-scroll) finds the page under a
  pen or mouse from the column; another page of the open note becomes live where it is and the same press starts
  there through the pad's one start path (`scroll.press`, onDown, or the T tool's tapTextAt). A finger is never
  routed (a T-tool tap is: the caret goes on the tapped page). A resting finger or palm never picks the page.
- Scrolling never changes the live page. The counter and ‹ › name the page under the middle (`scroll.view`); the
  settle only runs a waiting relayout or opens a neighbour day. So a settle swaps no layer and moves nothing.
- Rejected: one full PANote engine per page in view. Canvases, text layer, guards, undo and save all assume `cur`;
  duplicating them per page is the note-ui split (R8), not this fix. The router gives the same result for the user:
  the page under the pen gets the ink, with one engine retargeted at pen-down.
- Cost: a phone's zoom (ink page vs text page) changes only when a press makes another page live, not on scroll.

## Revision 2026-12-12 (v5.66.4): a settle changes no pixel on a phone (owner iPhone v5.66.3)

- Why: on a phone a settle on another day still opened it, its page became live, and (1) the phone's per-page fit
  re-zoomed the whole column when that page had no ink, and (2) pictures laid text and rules out on the unsnapped
  rule pitch while the live layer used the pitch snapped to the zoom, so typed text jumped ~4 px when a page went live.
- Decided: in scroll view the phone fits every page to the screen width (one zoom for the column, whatever is live),
  and a screen picture (printPage with no paper and no fit) uses the live layer's snapped pitch. Print is unchanged.
- Checked with three pages in view (390 px): test/note-scroll-phone-settle-e2e.test.mjs.

## Revision 2026-12-13 (v5.66.8): a Pencil press and a settle move nothing (iPad)
- A pen or mouse press since the last scroll picks its page itself: follow() opens no day after it. A Pencil tap on
  the lower page (another day) used to open that day, and the lift's follow() opened the day in the middle again, so
  the pages swapped at every tap.
- Neighbour heights come from the INK extent, as the live page sizes itself. Print's extent floors a stationery page
  at one sheet, so pictures stood 48 page px taller than live and the pages below moved up at each settle.
- A day that leaves keeps its page heights and its pixels until its copy is back (paint 'keep'), never a blank sheet.
- The counter (the note's page label and the year count) names the page in the middle of the view on every scroll
  event, on any day, as text only. It used to follow the open day only, so it moved at each settle and seemed to skip pages.
