# Phase 3 · Bible note（圣经笔记）— plan

Date: 2026-12-09 · Branch: feat/phase3-bible-note · ADR: docs/adr/0055-bible-note-passage-and-scroll.md

What the phase asked, and what was already true on main before this branch:

| Item | State on main | This branch |
|---|---|---|
| (a) The Bible note IS the Journal note (PANote at its marker) | Yes: `PANote.fullscreen` / `PANote.panel` with pen, text, photos, print; legacy text notes merge into the notebook on open (`legacyMerged`, tests in split-view / note-index) | Adds the Journal's scroll view (PANoteScroll, ADR 0054) to the Bible pad; `detach()` so a rebuilt pad (rotation) never leaves a second scroller |
| (b) 📖 Bible text into the note, linked back | No | `PABiblePassage` (web/bible-passage.inline.html): 📖 in the note's title row opens a small sheet with the passage being read (selected verses, else the first verse on screen); edit it to pick any range (the existing `parseRefs`). Insert puts a quote + a `#bible=<b>.<c>.<v1>-<v2>` link at the caret, else the page end. Opening the link jumps the reader there |
| (c) Note and Ask AI as floating / minimised / maximised windows, per device, one shared component | Yes: PAWin (ADR 0043), per device class, phone = full-screen sheet | No change |

Engine hooks added to PANote (note-ui is over budget, so hooks only, with a TODO naming the seam):
`opts.tools` (title-row buttons), `pad.insertHtml(html)`, `PANote.registerLink({test, open})`.

Not in this branch: a 📖 in the Journal (no reader to link to); the 📖 button on a phone stays in the title row
rather than folding into ⋯ (the Bible's header has no ✨, so it fits at 390 px; checked by screenshot).
