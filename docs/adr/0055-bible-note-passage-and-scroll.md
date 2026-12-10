# ADR 0055 — Bible text in the note (📖) and the Bible's scroll view

Date: 2026-12-09 · Status: accepted (branch feat/phase3-bible-note; plan docs/plans/phase3-bible-note.md)

## Context

Phase 3 asked that the Bible's note be the Journal's note, that Bible text go into a note easily with a link back,
and that Note / Ask AI be windows that float, minimise and maximise, remembered per device. The window part is
already PAWin (ADR 0043) and the note is already PANote; what was missing was the passage insert and the Journal's
scroll view in the Bible.

## Decision

1. **One Bible-only component, PABiblePassage** (web/bible-passage.inline.html, marker PA_BIBLE_PASSAGE_UI, carried
   by every Bible copy): the sheet, the link format and the inserted HTML. The host reads ranges with its existing
   `parseRefs` (the parser the AI replies' verse links use, R3) and fetches another chapter through the broker.
2. **The link is a fragment, `#bible=<book>.<chapter>.<v1>[-<v2>]`, never a URL.** (Since 2026-12-10 verses with
   gaps are a comma list of verses and ranges, `16,18` or `16-17,20`, ascending; the one-range shape is unchanged.) PANote's sanitizer keeps it only
   because the page registered it (`PANote.registerLink({test, open})`); a page that did not register it unwraps it
   to its words. Opening it is the host's own jump (`goChapter`, which flushes the note first); nothing reaches the
   shell's open-url gate.
3. **PANote gets hooks, not features**: `opts.tools` (buttons in the title row, built with createElement),
   `pad.insertHtml(html)` (sanitised like a paste, at the caret, else the page end, then committed).
4. **Scroll view in the Bible** is the Journal's PANoteScroll with `near:()=>null` (a verse note has no days).
   PANoteScroll gains `detach()` and remembers the device's last pushed value, because the Bible rebuilds its pad
   when the screen crosses the layout gate.
5. Strings are 中文 first, then English, like the Bible's other labels; the 📖 has a one-time PATips tip.

## Consequences

- A note copied to an app that does not register `#bible=` loses the link but keeps the words.
- A non-contiguous selection inserts the listed verses, linked as the range from the first to the last.
- Tests: test/bible-passage.test.mjs (link, parse, html, the engine's registered links), test/bible-passage-e2e.test.mjs
  (the user flow at 1280 px and 390 px, the scroller across a layout swap; Chromium and WebKit).
