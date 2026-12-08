# 0053 — The Journal as a bare page with a floating toolbar

Date: 2026-12-07 · Status: accepted

## Context

The owner asked for a full-screen notebook: the Journal opens as a bare page, the full title bar is hidden and,
when shown, slides over the page without moving it. Hiding it used to leave a band at the top, because the page
was always placed below the bar's height (note-ui `barClearance`). The Draw / Text rows docked into the title
bar, so hiding the bar also hid the tools. Settings were spread over three places (pen popover, ⋯ Page settings,
⚙ Settings).

## Decision

- `PANote.fullscreen({float:true})` (the Journal only): the page clearance is 0, the title bar is an overlay
  (`.pan-float .pan-top`, hidden by default), and the tool / format rows do not dock into it.
- `PANoteFloat` (web/note-float.inline.html, carried by note-ui) MOVES the pad's own `.pan-tools` and `.pan-fmt`
  into one draggable bar and restyles them. Nothing is copied: every button keeps its one handler, and the ⋯ menu
  rows press the pad's own hidden controls. One mode button toggles Draw / Text.
- One job per place: the pen popover is colour + size; ⋯ holds actions (and the title bar); ⚙ holds set-once
  switches. The switches stay the pad's own checkboxes; ⚙ drives them through `window.PANoteDevice` hosts read by
  `PASettingsRows` device rows (labels read from the pad, so the wording lives once).
- 自动隐藏顶栏 · Auto-hide top bar is kept with a narrower meaning: once shown, the bar hides itself after a few
  seconds (PAAppBar's idle clock). Off, it stays until hidden from ⋯. The overlay follows PAAppBar's hide / show.
- The bar's spot and minimised state are a per-device shell pref (`pa_floatbar`, "x,y,min", thousandths of the
  free room so a rotation keeps it in proportion).
- The Journal opens in Draw (`toolByContent:false`); the Bible keeps the content rule.

## Consequences

- The Bible's PANote is unchanged (no `float`).
- A locked (unreadable) note brings the title bar back by itself, so ☰ stays reachable.
- Tests: test/note-float.test.mjs (pure + wiring), test/note-float-e2e.test.mjs (Chromium and WebKit).

## Amendment 2026-12-08: one panel, a Pen button, per-tool ink

Owner on the iPad: two floating panels (tools and pages) were one too many, and once the highlighter was
picked there was no way back to the pen.

- ONE panel. The pad's page bar (‹ n/m ›, +, trash) is moved into the floating toolbar, like the tool and
  format rows (nothing copied, every button keeps its handler). A grip (⠿) sits first: a tap tucks the whole
  panel into one dot, a tap on the dot brings it back, and the grip also drags. ⋯ → "Minimise toolbar" is gone.
- Draw order: grip, mode, Pen, Highlighter, Eraser, Select, colour dot, Undo, Redo, pages, ⋯. The lit tool
  button says which tool is on. Pinned by test/note-float.test.mjs.
- A phone (≤600 px) keeps one row of 44 px targets: Select, Redo and the page controls move into ⋯
  (the page row carries "n / m").
- Each tool keeps its own colour and size for the open pad: pen (marker shares it), highlighter (yellow,
  the old fixed width as its default), eraser (size only; the old 18 px hit radius as its default). The
  colour dot shows the active tool's colour, or a ring sized to the eraser; its popover follows the tool.
  Not persisted across opens yet (in memory per pad).
