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
