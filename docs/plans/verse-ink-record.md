# Verse ink record · 经文笔迹记录

Why it exists: on 2026-12-19 the owner reported (iPad, Apple Pencil, John 7) that handwriting on the verses vanished.
Every proof of a cause so far used synthetic pen events. The record (记录) says what the iPad actually sent to the verse
ink and what the ink decided for each event, so the next report comes with evidence.

## How to send it

No new button. It travels in the existing Pencil log of the Bible app's note pad:

1. Right after ink goes missing, without writing more: open the Bible note (the note pad beside the verses).
2. Ink popover (the coloured dot) → **发送笔迹日志 · Send Pencil log**.
3. The pad confirms with the file name: `debug/pencil-log-<time>.json` in the Bible app's own data namespace
   (`data/bible/debug/`). Nothing leaves the device unless this is tapped.

The verse ink fills its ring from page load, whether or not the note pad is open; the pad's export adds it.

## Where it is in the file

The log (`kind: "pa-pencil-log"`, `v: 4`) carries two new keys:

- `vinkKeys`: the legend, one line per field (the same text as `VINK_KEYS` in `web/pencil-log.inline.html`).
- `vink`: the entries, oldest first, at most `VINK_MAX` (1500). A run of the same decision for one pointer (`add`,
  `hover`, `no-stroke`) is folded into ONE entry: `k` is how many samples, `t` the first, `te` the last.

What is never in it: positions (no x / y), verse text, note text, ink points. A stroke appears only as its point
count `n` and its path length `len`, rounded to 10 px.

## Reading it

Each entry has `d`, the decision:

| d | meaning |
|---|---|
| `start` | a pen-down inside the verse list started a stroke (`in` 1) |
| `add` | contact samples added to the open stroke |
| `hover` | a buttons-0 sample of the stroke's pen (not ink) |
| `lift-maybe` | the second hover sample in a row: the next contact sample ends this stroke (THE STROKE RULE 2, 4) |
| `no-stroke` | a pen contact sample with no open stroke: no ink. `in` 1 (on the verses) with no `start` before it: a pen-down never arrived; `in` 0 is writing elsewhere (the note pad, a button) |
| `pass` | a pointer that is not a pen (a finger, a palm) on the list: passed through |
| `off` | a pen-down while ink is disabled (a chapter still loading or unreadable) |
| `finish-kept:lift` | the stroke ended at its own pointerup and was kept |
| `finish-kept:rule3` / `rule4` / `outside` / `cancel` | kept, ended by a new pen-down, a lost lift, a pen-down outside the list, or a pointercancel |
| `finish-dropped:off` | ended while ink was disabled: not kept (a chapter read began under the pen) |
| `finish-dropped:cancel-bare` | a pointercancel on a bare pen-down: nothing to keep |
| `erase:<n>` | the eraser tool removed n groups |
| `scrub:<n>` | only in a log from v5.82.5 or older (a scrub over older ink removed n groups); the gesture was removed 2026-12-19 and no newer build writes it |
| `undo` / `redo` / `undo-refused` / `redo-refused` | the floating undo / redo buttons (or another caller) stepped history; refused while a stroke is open |

What to look for:

- Strokes that vanish with no `finish-dropped`, no `erase` and no `undo` around them: the ink was never lost by the
  verse ink. Look at the chapter save or reload instead.
- `undo` entries the owner did not tap: something (a resting palm?) pressed the floating undo button. The entry has
  no pointer type; its time against the strokes around it is the evidence.
- `no-stroke` runs with `in` 1 and no `start` before them: iPadOS did not deliver the pen-down.
