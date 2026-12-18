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

Owner rule after two review rounds (2026-12-17): SIMPLIFY; refuse the drop (items back where they were lifted, a clear
bilingual hint, Chinese first) rather than add machinery.

1. **Order: this day settles, the next day is written and confirmed by the node, the source second, the open last.** At
   the drop (`dayDrop`) the items are copied at the drop point in the next day's units and the pad is held (`edgeBusy`
   and `moving`: no pen, select, tool switch, turn, undo or redo). First this day's own save settles (`settle`: a flush,
   under `CFG.idleMs` 25 s, guessed from SAVE_TIMEOUT_MS plus margin; stuck: refused). The host's `edge.edit(id, fn)`
   (workspace/apps/notes) reads that note (`loadNote`), adds the copies to a clone (`intoDay`, pure; it refuses when
   fewer items would arrive than were sent), and has the NODE write it (`paSaveNode`, broker kind `save-node`,
   `PALocalSave.saveNode`: this note's own unsynced rows are synced first and one left refuses; then one merged push
   against the read; no local row, no offline queue; ok only with the node's word). Only then do the items leave the
   source page (tombstoned), and the removal's OWN write must be confirmed (the earlier writes were settled first, so the
   flush after the removal is that write); only then does that day open (`openNext`), with the items selected.
2. **Refuse rather than risk.** Offline (code `network`/`offline`): "离线时不能移到另一天 · Can't move to another day
   while offline". That day deleted elsewhere (`note_deleted`, at the read or at the node's write): "那一天已在别的设备上删除
   · That day was deleted on another device". No node answer within the deadlines or the move's backstop (`CFG.dayMs` 45
   s): the not-confirmed text, which says to delete one copy if a late write still lands. The same text for EVERY
   failure after the node's write was SENT, except an allowlist (`lsNotWritten` in web/local-save.js): the node's own
   refusals made before its atomic commit (409 `note_deleted`/`no_note`/`missing_pages`; a 4xx: bad path or data,
   body too large or incomplete, signed out, unknown route). Anything else after the POST left (a lost answer, a
   timeout, any 5xx such as a tunnel's 502 or 524 after the node committed, an unknown code, an unreadable answer)
   carries `sent` from `PALocalSave.saveNode`: the node may hold it, so a plain "the items stay here" would hide a
   duplicate. Inverted on purpose: a new failure kind falls on the hedged side, never on a silent duplicate. The
   offline text is shown only when nothing was sent: the read failed offline, or the shell already knew it was
   offline (`save-node` is in `OFF_NODE_KINDS`, refused with code `offline` before anything leaves).
   Any other refusal before a send: "没能移到下一天".
   Each puts the items back where they were lifted and saves that. Why node-confirmed (review B4): a write kept only on
   this device was synced later; if another device deleted that day meanwhile, the sync answered note_deleted, the local
   row was dropped, and the items, already tombstoned on the source, were on neither note.
3. **Two known copies, said aloud.** If the source save fails after the next day was written, the items are on both
   days until the guard's retry lands (its shrink allowance stays until a write lands, so the retry is never refused as
   a shrink); the flash says other devices show them on both days. If another note was opened during the wait, or this
   day's writes did not settle, both days keep a copy and the flash says so. Never none.
4. **History goes with the items (review B1).** Once the items leave the source page its undo and redo stacks are
   cleared: an earlier entry's snapshot held them and an Undo restored them under new ids (a silent duplicate when the
   source stayed open). The open clears the next day's history. A one-time tip `note-xday` says Undo cannot move them
   back, and to Cut, turn back a day and Paste. Dragging back to the previous day is not in scope.
5. **Settle first (review B3).** A source save in flight when the next day's write landed used up the shrink allowance
   the removal set; the removal's own write was then refused (blocked) while the flush reported the earlier write's ok,
   so the items stayed on both days for good. Waiting for this day's writes before the next day's write, and again
   before the removal, closes that.
6. **Ids: keep the ids the lift minted; no second re-mint.** A lift already tombstones the items' old ids and gives
   them new ones (ink-merge's "a moved item gets a new id, its old id a tombstone"). Those new ids go to the next day
   unchanged and are tombstoned on the source too, so a source copy saved meanwhile (an autosave during the wait) or
   held by another device (old ids, tombstoned at the lift) is dropped by every merge. Tombstones work per page, and
   page ids differ between notes, so nothing on the next day can match them. Deterministic ids were rejected: a later
   move of the same item could hit an id already tombstoned there, and the item would vanish silently.
7. **Undo: no cross-day undo.** The lift's undo entry goes at the drop, so Undo on the source
   cannot bring a copy back, and the source page's stacks are cleared when the items leave (point 4). Undo, Redo and a
   tool switch are refused while a move or a day's open runs. The tip `note-xday` says that Undo cannot move it back, and to Cut, turn back a day and Paste. Dragging
   back to the previous day is not in scope.
8. **Two ids per day, each where it belongs (first review round, its B1).** A day's notebook file carries its own notebook id, which in
   a real Journal is never its entry id (`promoteNote` mints the entry id, `freshNotebook` the notebook's). `edge.edit`
   looks days up by ENTRY id, so the pad asks the host for it (`edge.entry(1)`, the same book step as `edge.peek`) and
   calls edit with it; the NOTEBOOK id stays for the checks against what was painted (`slotAt` day), the note edit read
   (`intoDay` refuses another note's id, so nothing is ever written into the wrong note) and the opened pad (`pickUp`).
   The e2e suites seed days with differing ids, as production stores them; equal ids had hidden this.
9. **Journal only.** Only the owner Journal (workspace/apps/notes) paints the next day (`edge.peek`), so only it has
   a day slot; the Bible note has no spread.

## Consequences

- Seen by the user: the items stay as a ghost where released with "正在移到下一天… · Moving to the next day…", then that
  day opens with them selected at the drop point; a tip says Undo cannot move them back. Offline, or with no node
  answer, the drop is refused and the items go back where they were lifted with a hint.
- The cross-day move needs the node: it cannot be done offline (a refused drop, said so). That is the price of never
  losing an item to another device's delete.
- New broker kind `save-node` (web/index.html) and `PALocalSave.saveNode` (web/local-save.js, over budget: a TODO names
  the node pushes as its seam). The owner Journal (workspace/apps/notes) grows by the edit hook, `paSaveNode` and
  `stampEntry` (over budget; a TODO names the edge glue as its seam). The shelf Journal copies (shared-apps,
  workspace.example) are unchanged: they paint no next day. note-ui grows by the glue on N and one line in setTool.
- Tests: test/note-xmove-day.test.mjs (unit and wiring), test/local-save.test.mjs (save-node through the real broker:
  confirmed, merged after this device's unsynced edit, offline, deleted on the node), test/note-spread-xday-e2e.test.mjs
  (move; failures injected at the shell's fetch, offline, the node's note_deleted answer; a source save failing (B1) or
  held in flight (B3)) and test/note-spread-xday-2dev-e2e.test.mjs (another device's edits on both days), Chromium and
  WebKit. The old refusal case of test/note-spread-xmove-bc-e2e.test.mjs is gone with the refusal.
