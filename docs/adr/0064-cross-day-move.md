# ADR 0064: A selection dropped on the next day's page moves into that day's note

Date: 2026-12-17 · Status: accepted (owner: "finish move across. From user standpoint, it's a continuous page
irrespective of the days"; a direct exception to the writing freeze) · Extends the cross-page move of web/note-xmove
(v5.76), which refused this drop.

## Context

In the Journal's landscape two-page spread a box selection (ink, photos) can be dragged onto the day's other page or
onto the empty next sheet. The slot past a day's last page often shows the NEXT DAY's first page (a picture of that
note, from the host's read-ahead copy). A drop there was refused with "Cut, turn the page, then Paste". Each day is its
own note, the pad edits one note at a time, and both notes sync with other devices by item ids and tombstones
(docs/adr/0057, web/ink-merge.js).

## Decision

1. **Order: the next day first, the source second, the open last.** At the drop (`dayDrop`) the items are copied at the
   drop point in the next day's units and the pad is held (`edgeBusy`: no pen, select, turn, undo or redo). The host's
   new `edge.edit(id, fn)` (workspace/apps/notes) reads that note (`loadNote`, the open's own read and its 20 s
   deadline), adds the copies to a clone of it (`intoDay`, pure: `imApplyAdds`, so a retry adds nothing twice), writes
   it (`writeNote`, local-first then synced with the read as its base), then updates its cached copy and its row
   (`stampEntry`, now shared with the save hook in all three Journal copies). Only then do the items leave the source
   page (tombstoned) and the source note is saved; only then does that day open (`openNext`, as a press on its picture),
   with the items selected where they were dropped.
2. **Never a loss.** A failed or refused read or write of the next day, or the whole move's backstop (`CFG.dayMs` 45 s,
   guessed: read + write + margin, above the existing deadlines), puts the items back where they were lifted and saves
   that; a bilingual flash (Chinese first) says so. Nothing was written to the next day, except after the backstop,
   when a late write may still land: the text then says to delete one copy if both show. If another note was opened
   during the wait (which saved the source with the items), or the source save fails after the next day was written,
   both days hold a copy until the source's retry lands. The worst case is a visible duplicate, never no copy.
3. **Ids: keep the ids the lift minted; no second re-mint.** A lift already tombstones the items' old ids and gives
   them new ones (ink-merge's "a moved item gets a new id, its old id a tombstone"). Those new ids go to the next day
   unchanged and are tombstoned on the source too, so a source copy saved meanwhile (an autosave during the wait) or
   held by another device (old ids, tombstoned at the lift) is dropped by every merge. Tombstones work per page, and
   page ids differ between notes, so nothing on the next day can match them. Deterministic ids were rejected: a later
   move of the same item could hit an id already tombstoned there, and the item would vanish silently.
4. **Undo: no cross-day undo; a one-time tip instead.** The lift's undo entry goes at the drop, so Undo on the source
   cannot bring a copy back; the open clears the next day's history. Undo and Redo are refused while a move or a day's
   open runs. The tip `note-xday` says that Undo cannot move it back, and to Cut, turn back a day and Paste. Dragging
   back to the previous day is not in scope.
5. **Two ids per day, each where it belongs (review B1).** A day's notebook file carries its own notebook id, which in
   a real Journal is never its entry id (`promoteNote` mints the entry id, `freshNotebook` the notebook's). `edge.edit`
   looks days up by ENTRY id, so the pad asks the host for it (`edge.entry(1)`, the same book step as `edge.peek`) and
   calls edit with it; the NOTEBOOK id stays for the checks against what was painted (`slotAt` day), the note edit read
   (`intoDay` refuses another note's id, so nothing is ever written into the wrong note) and the opened pad (`pickUp`).
   The e2e suites seed days with differing ids, as production stores them; equal ids had hidden this.
6. **Journal only.** Only the owner Journal (workspace/apps/notes) paints the next day (`edge.peek`), so only it has
   a day slot; the Bible note has no spread.

## Consequences

- Seen by the user: the items stay as a ghost where released with "Moving to the next day…", then that day opens with
  them selected at the drop point; a tip says Undo cannot move them back.
- The host's notes app grows by the edit hook and `stampEntry` (over budget; a TODO names the edge glue as its seam).
  note-ui grows by two lines of glue on N.
- Tests: test/note-xmove-day.test.mjs (unit and wiring), test/note-spread-xday-e2e.test.mjs (move, failures with
  injected faults, undo) and test/note-spread-xday-2dev-e2e.test.mjs (another device's edits on both days), Chromium
  and WebKit. The old refusal case of test/note-spread-xmove-bc-e2e.test.mjs is gone with the refusal.
