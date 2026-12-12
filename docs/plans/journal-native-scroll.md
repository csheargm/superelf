# Journal scroll view, rebuilt to scroll like Notability (owner approved 2026-12-11)

Builds on ADR 0054 (one live page inside a column of pictures). What changes:

1. Native finger scroll (原生滚动). Today a finger drag in the drawing tools drives `stage.scrollTop` by hand
   (note-ui `scrollTouch`), because the ink and the stage refuse every native gesture (touch-action:none and
   touchstart preventDefault). No momentum. In scroll view, while no pen owns the surface and finger drawing is
   off, the stage carries `.pan-native` (touch-action:pan-y) and the touch guards let a finger (not a stylus)
   touch through, so iPad Safari scrolls with its own momentum. A pen down, or finger drawing on, puts the
   guard back for the next touch (palm rejection unchanged). Deleted: the manual scroll in scroll view.
2. Straight on across days. The column holds every page of up to DAYS_EACH_WAY (2, guessed: about one fling)
   notes above and below the open one, from the host's copies (PANoteVisits + read-ahead, now ±2). A note not
   read yet is a placeholder one sheet high; when its copy arrives the column keeps the reader's place.
3. Stable place (锚定). Every relayout keeps the block under the top of the view at the same screen spot,
   keyed by (day, page). Deleted: the three special cases (same-day `ob`, the crossing `anchor`, `boundaryY`).
4. No shift while the pen is down. A relayout asked for while a pen is down (or a stroke is live) waits for
   the lift. The live page still follows only once scrolling pauses; read-ahead and autosave defer while
   writing (ink release 1's rules, kept).
5. Bounded memory. Canvases are kept across layouts (no rebuild each time), painted within 2 screens of the
   view and released (width 0) beyond that (KEEP_SCREENS=1 since v5.62.2: 2 neared the iPad canvas memory cap).
6. Flip mode and the Scroll/Flip toggle stay as they are.

Files: web/note-scroll.inline.html (rewrite, under 300 lines), web/note-ui.inline.html (the native-scroll
switch only), workspace/apps/notes/index.html (near(d) walks ±2, readAhead ±2).

Tests (WebKit e2e): three notes in one column; text and ink drawn on each; far pages released; a pen stroke
on page 2 lands on page 2; no jump when a note above arrives. Frame times measured while wheel-flinging at
the iPad 13-inch page size.
