# TODO · 待办

Problems found while doing an asked-for task, not needed for that task. One line each; the task
that found it in brackets. Pick from here; do not open a side session per item.

- On hold by owner request — cross-app AI assistant and further Journal bookshelf design work. Revisit after using the journal shelves. Preserve existing chats, recall permitted past notes with page links and support brief evidence-backed answers on request.

- Journal follow-up (R15) — use entry IDs in continuous preview cache keys when two notes have identical timestamps. Normalize case variants of offline journal names in summary thread keys to avoid splitting one history.

## Save backstop, the rest · 保存兜底的余项 (2026-12-20, review of fix/busy-gaps, ADR 0068 item 10)
- Rare race, data loss only with no device store (tried locally, unit harness): a whole save-data of a path is in
  flight, an ink-add of the same path is sent after it and succeeds, then the whole save fails; the partial add raised
  e.sent, so the failed save is no longer "newest", appFrameUnsaved() is false and the entry is deleted. Contradicts
  item 10 ("its success clears none"). Fix: partial writes get their own counter; pin with a unit test.
- Save POSTs have no time limit (R19); a hung save keeps the page busy until the browser's own timeout or the app closes.
  Fails closed, but needs a whole-call deadline that records the save as failed.
- test/save-backstop-scan finds write kinds by a name regex (save|write|put|store|ink-add): a new kind named 'set-...' or
  'append-...' that writes app data would not be flagged (its broker-side test does catch a new /api/save-* branch).
- The record is cleared on any {pa:'here'} from the frame; only PALeave posts it today, but no scan pins that.
- Writes not in the record (read in the code): pref, set-app-settings, convo-rename/delete, notify-at, reminder-remove,
  action-decide (uploads and meal-photo are listed below).
- Flake seen once (WebKit, test machine, release run of v5.85.5): boot-first-e2e:144 "MUST HOLD (switch on): a refused
  session" saw '/app/owner/probe/' asked after sign-out; passed on the next WebKit run of the same tree and in Chromium.
- Journal in WebKit (test machine): after the node recovered, 1 of 2 synthetic strokes was on the node; no reload
  happened, so nothing was lost to an update; whether the second synthetic stroke was ever taken is not determined.

## Built-in app follows the repo, the rest · 内置应用随版本更新的余项 (2026-12-20, fix/smart-notebook-owner-follows)
- BUG, own-bar apps (Bible, Journal/Notes: meta.json "ownBar": true) cannot reach 换成最新内置版 · Use the latest
  built-in version: the server offers it, but the shell bar with its ⋯ (and the item, the tip) is hidden while the app
  draws its own bar. Fix direction: an item in the own bar's menu (as its Home long press asks for Change this app), or
  a message from the own bar that opens the shell's ⋯ menu. Then flip the KNOWN GAP case in test/builtin-take-e2e.
- DONE for apps that show the shell bar (fix/take-builtin-version; not the own-bar apps above): an edited app's ⋯ offers
  换成最新内置版 · Use the latest built-in version
  (lib/builtin-take.mjs, web/builtin-take.js); Undo last change brings the edited page back. Left: its one-time tip
  waits until the app bar is shown (an app opens with the bar slid away), as every bar tip does; nothing tells the user
  at start-up that an edited app was kept (the audit line only). Not tried on a real iPad or iPhone (Playwright only).
  Review B1: the take forgives every problem the built-in page has by itself (the trusted release); only what it would
  break beyond the page (meta.json, the app's data) rolls it back. So a broken built-in page is caught before release
  by the repo's own page tests (test/app-scripts, test/builtin-take-real-pages), not at take time.
- Pre-existing, WebKit only (test machine, 2 of 2 runs on v5.85.6 and 2 of 2 on the v5.86.0 release tree; CI's WebKit
  job does not run it, as it has no [webkit-ci] tag): app-edit-e2e:267 "mouse: the bar brought back by the handle
  stays" fails at its touch CONTROL, the bar shown by a tap on #barpeek does not slide away within 6 s. Chromium passes.
- The owner's meta.json is never updated (only index.html is): an owner copy published before 6b20bf14 has no
  "langFirst": "en". Read in the code: only test/zh-first and test/lang read langFirst, so nothing the user sees changes.
- Git-updated nodes (git pull or deploy.sh; read in the code, not tried): .gitignore tracks workspace/apps/*/index.html
  and meta.json, so an owner who already has an untracked workspace/apps/smart-notebook sees git refuse the fast-forward
  ('untracked working tree files would be overwritten') until that folder is moved. No data lost; same as Tasks, Sunday Study.
- Test nit: smart-notebook-owner-follows PAGES replaces 5 of the 7 old pages; 3ee5e689 (2a3e7082) and 811e48d9 (1cc6b1e2)
  are only pinned as known versions, not replaced (a review probe replaced both correctly).
- Still as in the Journal: the hand/pen toggle shows only under Draw, and its labels say "Finger scrolls", not "turns pages".
- Tips component (web/tips.inline.html): the home's cover buttons under Smart Notebook's full-screen pad count as
  controls in the way, so the sn-swipe-turn tip sits above the page bar by about 140 px (WebKit 390x844), 76 px
  (Chromium 390x844) and 6 px (820x1180). Controls covered by an overlay should not count.
- Not verified: the phone swipe turn and the sn-swipe-turn tip in the iPhone Simulator or on a real phone (tried only
  in Playwright WebKit and Chromium with touch). The tip's English half was not seen in a browser run (the test
  browser shows Chinese only); its order is pinned by test/smart-notebook-curl.test.mjs.
- Test gap (smart-notebook-curl-e2e, phone hand/pen case): after the reload the stroke is checked on disk only; the
  canvas check reads page 1, not page 2 where the stroke was drawn.
- iPad Simulator (iPad Pro 13-inch Safari, finger drawing off by default): the drag, flick and ‹ › turns all show the
  curl. A drag released short of about 35% springs back; a finger held over FLIP_HOLD_MS (350 ms) turns nothing. (The
  swipe-turn tip was added later, fix/smart-notebook-phone-turn.)

## Update at launch or return, the rest · 启动或返回时更新的余项 (2026-12-19, fix/stale-build-simple, ADR 0068)
- Five apps keep typed text in a box that lost focus only for a Save button (Brainstorm, Calendar, Church, Family,
  Rise); the busy check does not see that text, so a reload at launch or return can drop it. test/busy-typed-text lists them.
- bible-note-chapter e2e fails 3 tests in WebKit on main too (seen on the test machine, not analysed).
- Not tried on an iPad or a real link: the reload at launch or return, the cover, the stop path after update_commit_ms.
- Possible UX gap (headless WebKit only): while the held reload is pending, requestAnimationFrame did not run, so the
  cover "更新中… · Updating…" painted only after it was removed (Chromium painted in 16 to 48 ms). Input is still held
  by the cover's focus. Needs one Simulator look on a stalled reload.
- e2e case l raises the cover with updCover(true) only; a stronger l calls updAutoReload() with the shell held, reads
  focus in the same evaluate, and avoids page.evaluate and mouse.move (both wait on the held navigation) until input ends.
- Background requests while the cover is up (PUT /api/profile about 20 ms after, POST /api/save-data at 2 to 3.4 s):
  not caused by input, note files unchanged; source not traced.
- Not verified: whether the focused cover shows a focus ring.
- stale-build-e2e case d failed once in WebKit ('every stroke reached the node 2 !== 16'), then passed 3 of 3 alone;
  case d never raises the cover. May exist on main too, not verified.
- note-keyboard-lift-e2e:65 (listed below) failed 2 of 7 Chromium runs on the v5.85.2 tree on the test machine and 0 of 6
  on v5.85.1, always at its CONTROL wait 'the caret line inside the keyboard band' (before any keyboard step). Not analysed.
- New CI flake, not yet root-fixed: note-scroll-pen-e2e:87 'pinky on the upper page, Pencil on the upper page' timed out
  waiting for the stroke saved to the upper page (CI run 50600234277, Chromium shard 4/5, v5.85.2). On the test machine it
  passed 3 of 3 file runs on v5.85.2 and on v5.85.1, and 32 of 32 pinky cases with two runs at once. The change does
  not touch pen routing or saves (read in the code). Next step: log the pen's refusal reason on a diagnostic branch in CI.

## GPT review of v5.85.2 (573bcde6..6dde39c9), confirmed in the code, not fixed · GPT 复核 v5.85.2 的余项
Left by the save backstop (ADR 0068 item 10), not data loss:
- The Bible: a chapter whose verse-mark save failed and that the reader then left keeps the page busy until the app
  closes (its retry ladder runs only on that chapter). Not tried.
- `upload` and `meal-photo` failures are not in the broker's record (the picture is reported where it was picked);
  review whether a picture inserted in a note before its upload failed should count. Not tried.
Data-loss class, older than v5.85.2 (v5.85.1 reloaded on any poll with fewer checks; v5.85.2 narrows it to launch or return):
- web/busy.inline.html: the app's busy:false reply and a later pa-input are separate messages; a key or stroke in the ms
  between the reply and the parent's last check reaches the old page and is lost. Not tried.
Wrong build taken or missed, no loop, no data loss (new in v5.85.2):
- web/sw.js readyShell is one worker-wide slot taken by any fetch of the same URL: another tab opening / within 10 s takes
  it and the reloading tab goes the normal network-first way.
- web/cache-first.js prepare: a worker replaced between the ready answer and the reload has no ready shell; the ack is
  matched by kind only.
- web/sw.js FRESH_KIND accepts any same-origin URL as the shell to prepare (also /app/ pages); restrict to shell paths.
Minor:
- web/update.js reloadedTo keeps only the last build: B, then C, then B again (a rollback) allows a second reload to B.
- auto_update: a device's remembered true can authorize a reload before the node's new false arrives at boot.
- Settings opened during a launch check stays on "Reading the node's build…" (check returns busy-checking, no redraw).
- lib/offline.mjs: update_poll_ms, update_ready_ms and update_commit_ms have no upper bound; past 2^31 ms a browser
  timer fires at once, so a huge update_poll_ms polls /api/build in a tight loop.

## Smart Notebook curl page turn, the rest · 智能笔记本卷页翻页的余项 (2026-12-19, feat/curl-default)
- Already on main before the curl (same on both builds, Chromium and WebKit, synthetic events): in landscape, a finger
  swipe made while a pen stroke is held turns the page and that pen stroke is not saved; in portrait and on the phone
  the pen blocks the turn and its ink is kept. How often a real iPad hits this is not verified.
- Already on main: on a 390x844 phone, a slow finger drag of 0.6 screen width in 150 ms steps turns no page.
- DONE (fix/smart-notebook-turn-choice): the shelf ⚙ now shows the Journal's 翻页：卷页（不勾选为平移） · Page turn:
  Curl (off: Slide) row, so a user picks Curl or Slide by hand, also under Reduce Motion. (The phone finger-draws
  default no longer applies to Smart Notebook: fix/smart-notebook-phone-turn.)
- Not verified: whether the reporting iPad really has Reduce Motion on (the most likely cause of "no curl").
- Test gap (review of fix/smart-notebook-turn-choice): smart-notebook-turn-choice-e2e does not test "Slide picked
  without reduced motion slides" and does not check ink after turns under a picked Curl (a review probe did both).
- Test note: on a 390 phone the ink canvas rescales after a page gets ink (fit-width), so a fixed pixel-position ink
  check across turns misses real ink; check "any ink on the page" instead.
- Mid-curl in the iOS Simulator a stray 'Page 1' label sits at the far top-left of the incoming page.

## From PDF and PAPdf, known limits · 从 PDF 新建的已知限制 (2026-12-19, feat/smart-notebook-from-pdf, ADR 0067)
- OWNER DECISION: a hostile PDF no longer freezes the tab (the parser yields; Stop and page_ms work) but its heap
  grows ~110 MB/s until page_ms (10 s) fires, and one huge operand still blocks. Accept that, or design real preemption
  (read the PDF on the node with a process timeout; a worker is forbidden by the sandbox). ADR 0067 known limits.
- After a crash mid-import, up to 4 pages lose their PDF text (the sidecar is written every 5 pages); the AI reads
  those pages' pictures instead.
- Not tried on an iPad: the Files picker inside the sandboxed frame with accept=application/pdf, a large iCloud PDF
  (pick waits 10 s for it, guessed), import time and memory. Measured only on a Mac in Chromium and WebKit.
- PANote's picture cache (imgCache, web/note-ui.inline.html) never evicts: paging through an 80-page PDF notebook keeps
  every decoded page (~1 GB estimated) and may crash an iPad tab. Needs a shared LRU at the note-images seam; the file
  is over budget and under the writing freeze, so it waits for the owner.
- No real JBIG2-encoded PDF was tried (no encoder at hand); only the decoder wiring is tested. Get a fixture.
- Nightly review 2026-12-20, three findings inside the vendored pdfjs-dist 6.5.438 files, NOT patched here: the files
  are an exact, hash-pinned upstream copy (tools/vendor-pdfjs.mjs), a hand patch of minified upstream logic has no
  fixture to prove it, and each belongs upstream. Re-check all three at the next PIN upgrade.
  (1) jbig2.fallback.js: the refinement-region decoder is said to check the first referenced segment again and again
  instead of walking the reference list; scanned (JBIG2) images may draw wrongly. Needs the JBIG2 fixture above first.
  (2) pdf.min.mjs: moving different annotations within one second merges into one wrong undo command. The import
  never turns the annotation editor on, so no user reaches this code.
  (3) pdf.min.mjs: a contrast calculation uses nonlinear RGB values. Same editor/highlight code, not reached.
- Japanese and Korean cMaps are not shipped: such text loses glyphs (the import warns). Symbol/ZapfDingbats without
  embedded fonts use system fonts.
- Orphan uploads: a page uploaded but never saved (a crash between the two, or a notebook deleted after a stop) stays
  in uploads/; there is no broker delete kind.
- The node OCRs every PDF page, also those with a text layer; the AI gets both sources by design (one rule, no scan
  guess), so the cost is local Vision time per page, not a wrong answer.
- The AI context keeps pages in order and cuts at ctx_chars with a note; it does not centre on the open page.
- Test gap (review, mutation check): in smart-notebook-pdf-e2e test 8 the "each source is cut at page_ctx_chars"
  assertion passes without the cut, because pdf.js drops the end of the 270-letter line past the Letter page edge.
  Put the long text on a wide page or over several lines. Also add a pending-picture-with-PDF-text case and an
  equal-except-spaces case (both mutations survived). With default settings PAGE_TEXT_MAX (6000) equals
  page_ctx_chars, so the cut only acts on picture transcripts today.
- UI nits from the review screenshots: the sn-pdf first-use tip sits about 360 px above the New notebook sheet at 820
  (the shared tips component keeps tips off controls); behind the "Stopped" sheet the shelf still reads "Your shelf is
  empty" until the sheet closes; on a 390 cover tile the "import stopped at k/n" line is cut off.
- The Select tool can move or resize a PDF page picture (undoable): a locked-image flag would be a PANote change.
- The demo node needs pdf.max_pages lowered in its config (visitors have 20 MB), not yet set.
- Page weight: Smart Notebook grows by ~3.1 MB raw / 1.2 MB gzip. If more apps adopt PDF, hand one shared copy over
  through the broker instead (a new broker kind, its own review).

## GPT review of From PDF, the rest · 从 PDF 新建 GPT 审查的余项 (2026-12-19, fix/pdf-review)
- SECURITY NOT REVIEWED BY GPT: run 1 failed (3.3 MB diff over Codex's input limit), run 2 declined sandbox escape,
  script and prompt injection and hostile PDFs; only my own reading of the code covers them. Rerun that scope alone.
- Prompt injection: PDF text goes into the chat turn verbatim inside `"""` (contextPrefix); a PDF holding `"""` closes
  it and its rest reads as the user's request. Escape or fence it and mark it untrusted (photo transcripts too).
- The final sidecar save is never retried: a PDF of 4 pages or fewer writes its text only at the end, so one failed
  write loses all of it for the AI (the user sees the message; the pages are saved). A rejected save now shows (.catch).
- Stop during an upload, or a failed addPage, leaves that page's uploaded picture in uploads/ (the orphan class above).
- No single-import guard: two importPdf calls at once share PAPdf's canvas and the sheet state. The sheet covers the
  page, so only a second caller in code (the Journal, next) could hit it.

## Bible Next / Previous and scrolling, known limits · 圣经翻页与滚动的已知限制 (2026-12-18, fix/bible-nav-scroll)
- Not tried on the iPad or in the iPad Simulator: a Pencil tap on Next / Previous, and scroll feel with a large local
  store. Both proven in Chromium and WebKit with dispatched pen events and measured stores only.
- PEN_STALE_MS (2 s) and SCROLL_SETTLE_MS (80 ms) are guessed. A Pencil held perfectly still on the glass for over 2 s
  stops counting as down (the palm window then runs from its last move).
- test/bible-press-e2e.test.mjs open() can fail with ENOTEMPTY when it clears notes/ while the node still writes the last
  test's page store (.ps); seen once in WebKit on the test machine, passed on rerun. Wait for the save before clearing.

## Verse ink vanish, the rest · 经文笔迹消失的余项 (2026-12-19, fix/verse-ink-vanish)
- STALE INK CODE after a deploy (proven locally in Playwright WebKit with a real service worker, not on the iPad): a Bible
  page left open over a deploy keeps its old frame until visibilitychange or the 15-minute poll; a relaunch whose shell
  answer takes over shell_timeout_ms (2 s) runs the cached old build, and with "open last app on launch" on, the boot
  check only offers "Update ready" (PABootFirst.holds()) instead of reloading. An ink fix can then be tested on old code.
  Root fix (its own session, update subsystem, R2): run PAUpdate.check() once the early-opened app answers busy:false
  instead of prompt-only (keep prompt-only for the afterReload loop breaker), and also check on pageshow/focus.
  Meanwhile the release report names the footer build the owner must see before trying an ink fix.
- Palm on the floating undo / redo cluster: a finger tap on undo removes the newest stroke (one per tap; read in the code,
  tried in Chromium only). Whether iPadOS lets a resting palm click it is NOT verified; the verse-ink record
  (docs/plans/verse-ink-record.md) now logs every undo with its time (not the tap's
  pointer type), so an undo the owner did not tap shows in the next owner log.
- test/ink-verse-lost-lift-e2e.test.mjs and its siblings dismiss only the first tip; a tip that shows later (one waits for
  the first pen) can take a pen-down on its close button (seen in the new vanish e2e, 1 run in 8, fixed there by
  dismissing before each pen-down). Same fix for the siblings if they flake.
- Scrub-to-erase removed for good (owner decision 2026-12-19, ADR 0028 point 4): the verse-ink TIP now points at the pen
  sheet's eraser and undo. Its tip id is unchanged, so a device that dismissed the old tip will not see the new text.

## Verse ink lost strokes, the rest · 经文笔迹丢笔画的余项 (2026-12-18, fix/verse-ink-lost-strokes)
- Verse ink now follows THE STROKE RULE (web/ink-anchor.inline.html, top: no timers); the Journal pad keeps its own
  time-gap rule (HOVER_END_MS). Whether the pad should move to the same rule is an owner decision; nothing changed there.
- Line writing wider than the column even at MIN_LINE_S (0.6) still runs off at the right: the slide stops at the line's
  start. Only reachable when one line was written across more than 1.67 of today's column (an iPad line on an iPhone).
- Rule 1 trusts the pen-down's target. If a pen-down ever arrived retargeted to the list by a pointer capture left over
  from a lift the page never saw, it would count as inside. Not seen; not verified.
- Whether iPadOS sends overlapping pen sequences or lost lifts to the Bible page, and whether the owner's portrait
  layout reached the 0.6 floor, is not verified on a device (synthetic events only).

## First stroke on the neighbour day's page, known limits · 邻日第一笔的已知限制 (2026-12-18, feat/one-press-next-day, ADR 0066 step 2)
- Playwright WebKit: a tab reopened right after setOffline(false) got 503 from the service worker for the app page and the
  Journal never loaded (test machine). The offline e2e case blocks the worker. Not verified on iPad Safari; may be the
  emulation only.
- Strokes kept only through the pending adds (the day never opened here) are joined by the node in the order of their
  ids; the id's ms-time prefix wraps every ~16.8 h, so two strokes made across that instant could be swapped. Read in the code.
- The eraser and the lasso on the neighbour day's picture only open the day, and the rest of that drag does nothing
  (round 3, the one root rule: onMove/onUp act only for a pointer whose pointerdown the pad accepted). By design.
- A Draw stroke on a day with no stored page id (a day saved before page ids, today's blank page) is not kept; the
  reader is told to write it again (round 3, simplified from a join by position). To keep it would need that day's
  page ids stored first (a migration on read), not a third join path. Owner decision. Today's blank page shows only past
  a last day dated earlier than today (round 4): past today's own note the slot is its next sheet and the stroke is kept.
- test/scope-name-clash sees only the FIRST name of `const a=1,b=2`: a second name `own` clashing with an existing
  `const own` in PANote parsed nowhere and every Journal e2e timed out (round 3, caught on the test machine).

## Home top cards, known limits · 主页前三张卡的已知限制 (2026-12-18, fix/home-top-order)
- DONE (owner 2026-12-18 "Hide duplicate", fix/shelf-hide-duplicates): Home and the ☰ drawer no longer list a shelf or
  family entry whose slug is one of the member's own apps (web/app-order.js shelfShown), so the own card is the only one.
  Known limit: a member whose own app shares a slug with a DIFFERENT shelf app (same name, other code) no longer sees
  that shelf app on Home or in the drawer; it still opens by link (#open=shared/<slug>). Both use the member's one
  data/<slug>/ folder anyway. The ☰ Family Apps catalogue (/api/family-apps) still lists such apps with its ✓ mark.
- After a ▲/▼ move the node stores every own app in the order shown (web/app-order.js shownOrder), so a fresh app keeps
  its shown place, but a later open of another app now goes above it (before, a fresh app stayed first until opened). A
  fresh app another device already opened sits at its place in appOrder, not first. Tried locally (unit + e2e).
- Two tabs of one device sending opens at the same moment: if their PUTs reach the node in the other order, an older open
  can land above a newer one (one tab sends one PUT at a time; tabs do not share a queue). Read in the code.
- An offline device keeps an open and resends it when it is back (web/app-order.js send at boot), so an old open can land
  above a newer ▲/▼ move made on another device meanwhile. Fix idea: send each open's time and let the node skip opens
  older than its last move. Read in the code.
- A freshly created app is first in the drawer (web/app-order.js shownOrder) but not among the home's three large cards
  until it is opened. Already so on main. Read in the code.

## Move to the next day, known limits · 移到下一天的已知限制 (2026-12-17, feat/xmove-next-day, ADR 0064)
- Undo cannot move items back across days; the source page's undo and redo are cleared after a move. The way back is Cut,
  turn back a day, Paste. Dragging back to the previous day is not in scope.
- A tab closed after the next day was written but before this day's removal was saved leaves a copy on both days, and
  nothing says so when the Journal opens again. Not verified (from the release review).
- Two devices that move the same selection at about the same time give two copies on the next day. Not verified (from the release review).
- intoDay always writes to the next day's FIRST page, whichever page of that day the spread showed. Read in the code.
- The move needs the node: offline it is refused with a hint (by design, ADR 0064 point 2).
- Every failure after the next day's write was sent (any 5xx, a lost answer, an unknown code) shows the "not confirmed,
  delete one copy if it appears twice" text, even when the node wrote nothing (for example its own write_failed 500).
  Truthful but can name a copy that does not exist. Read in the code.
- Only the owner Journal paints the next day; the shelf Journal copies and the Bible note have no next-day slot.
- web/local-save.js and workspace/apps/notes/index.html grew while over the size budget; their TODOs name the seams
  (node pushes; the edge glue).

## Spread facing page edit, known limits · 对开页另一页书写的已知限制 (2026-12-17, fix/spread-facing-page-edit)
- FIXED 2026-12-18 (fix/facing-stroke-race): a MOUSE stroke begun while the opened day still slid in (FLIP_MS, about
  320 ms after the day shows) was dropped whole. Cause (tried in CI, diagnostic run 50256190222): onDown refused it on
  `flipping` (the slide), not on edgeBusy (the open had ended, edgeBusy false); a nib and a finger end the slide at once, a
  mouse did not. The mouse now takes the same settle path (test/note-flip-settle-mouse, the facing-edit-more e2e).
- A pen on the facing picture during a page slide inks both pages (penLandsInFlip). Also on main before this change.
- An eraser press on the next day's picture that is dragged onto live ink erases after the open. Also on main before this change.
- Undo of the sheet's ink while its first save is still in flight makes the next save refused until allowShrink. Read in the code.
- take() for a page of the same day does not check for a stale picture. Read in the code.
- A second takeSheet after an explicit add of a page can store one blank page. Read in the code.
- WebKit under Playwright: Backspace with focus on BODY goes back in history. Not verified on iPad Safari.
- Test weaknesses in the facing-edit e2e files: the sweep loops may end early, the offline assertion accepts any flash,
  and the one-time hint is not tested across a second open.

## Review of the 2026-12-17 nightly fixes, the rest · 夜间修复复查的余项 (2026-12-17, nightly-1217-ship)
- Journal launch copy kept after a failed list read: Retry now reads the list again (boot's first early.failed site). The
  two other sites that keep the copy (a list that is not an index, a failed read of the pre-Tier-2 notebook on a first
  run) still have no way back but reopening the Journal: Retry reads only the note and the gate stays shut. Read in the code.
- Flaky, WebKit, test/note-launch-review-e2e.test.mjs 'the list read hangs and fails...': its warm open timed out twice in
  six runs of the three launch suites side by side (0 in three runs of the file alone). The Journal had opened the
  "New Note" of the test before it (2 strokes), so that test's last list write reached the node after this test's
  N.reset(). Fix: the test before waits for its list write (N.index() names the new note with its final state) before
  it closes its context. Not caused by the 2026-12-17 changes as read in the code; not verified on the base.
- The pad's save backstop for a strict launch copy (roFrozen in the guard's write) stops the save, not a change made in
  memory by a control that forgets roRefuse; such a change is saved by the guard's retry once the copy is released.
  Each control must still ask roRefuse. A scan test for controls that call scheduleSave or guard.touch with no
  roRefuse on their path would catch a third one. Read in the code.
- Bible: a thread named by the node after the reader moved to another chapter is now refused (setConvoId with PAChat's
  scopeAt) and said, so the verse it was asked on gets no pointer and its next Ask AI starts a new thread; the
  conversation stays in the ☰ list. Better: write the pointer into the chapter it was asked on (read that file, set
  chat[k], write, as summaryOffChapter does for a note). Tested on the unit harness with the real page source; not run
  with a real chat turn in a browser.
  The chat side of the same case is closed: PAChat keeps a loaded thread, and takes a late thread id as its current
  one, only in the scope it was loaded or sent in (scopeNow, test/chat-scope-cache.test.mjs), so John 4 v5 no longer
  shows or continues John 3 v5's thread. Left, read in the code and not reproduced: a side chat pane still showing a
  verse with no thread yet while the reader turns the chapter binds its first turn to the new chapter's verse (send
  takes the place at send time, not the place the pane was loaded in). Not run with a real chat turn in a browser.
- Flaky, Chromium, test/chat-verify-keep-e2e.test.mjs 'bible ...: a tapped Verify is still on after a reload': the
  Verify pill did not show within 60 s once in four runs (the one run with five other browser files side by side;
  0 in two runs of the file alone). Cause not looked for.

## Read-only copy, the rest · 只读副本的余项 (2026-12-17, nightly-1217-notes)
- The read-ahead copy of a cross-note turn (previewing, not strict) is not covered by roRefuse: a toolbar Paste, add page,
  photo or paper change made while its read is in flight is replaced by the node's copy with no message (pull: NB=clean;
  only pen ink is held). The window is the read time. Read in the code, not forced in an e2e.
- roRefuse covers the pad's own controls and keys. The host calls (pad.insertHtml and the like) are not gated in the pad;
  the Journal holds its own actions with listWait. Read in the code.

## Cross-page move, the rest · 跨页移动的余项 (2026-12-17, feat/spread-cross-page-move)
- Blank pages are never pruned: a move onto the empty next sheet followed by its undo, or by a move back, leaves an empty
  page in the note (v5.76.2 keeps the page on undo so its tombstones reach the node; GPT #3). Removing a page safely
  needs the node to apply the page's tombstones to a copy another device wrote (psMerge keeps that copy whole). Tried on the mini.
- Autosave during a finger or mouse select drag (GPT #1, rare race, permanent duplicate): a save stores the source with the
  ids retireSel minted, then the drop removes them with no tombstone (note-xmove drop); a second writer that loaded that
  save brings them back on the source via imMergePage. Cheap fix: imTombstone(src,id) per moved item at the drop. Read in the code.
- After a mid-drag autosave, a refused next-day drop restores the old ids in memory but schedules no save, so the stored
  copy keeps the re-minted ids and old-id tombstones until the next save (GPT #2; same items, no loss). Read in the code.
- A palm or finger rejected at pointerdown by penNear() still reaches selUp on its pointerup (no pointer-id check), ends
  the Pencil's drag early, and X.drop uses the palm's clientX to pick the page (GPT #4; the early end predates the move). Read in the code.
- Lost or never-taken pointer capture for a finger or mouse: a release over the facing picture never reaches ink, so
  moveDrag, dragLayer and the .pnxm-ghost stay until the next drag in the box or a tool change (GPT #5). Read in the code.
- No drag layer (memory fallback): X.drop returns before it checks the slot, so a drop on the next day's page is clamped
  onto the source page and saved, with no bilingual hint (GPT #6; no loss). Read in the code.
- With 60 undo entries (MAX_UNDO) the lift's pushUndo shifts out the oldest; a refused drop pops the lift but cannot bring
  that entry back, so one oldest undo step is lost on a move that did nothing (GPT #7). Read in the code.
- Next day exists but its copy is not read yet: the slot shows the empty sheet, so a drop there adds page n+1 to today's
  note while a turn goes to the next day. Read in the code.
- slotAt in web/note-spread.inline.html ignores stage.scrollLeft; correct only while the spread never scrolls sideways. Read in the code.
- Real move into the NEXT DAY (plan step 6): refused today with a flash; needs ink-add for pictures, adds before rows and
  a re-target on note_deleted, plus its own GPT review. Waits for the owner's word.
- Pointer capture for a finger and the Pencil on real iPad WebKit (the facing picture under a held drag): the e2e aims
  events at the ink layer as capture would; tried on the mini headless only, not on a device or the iOS Simulator.
- Memory fallback (no drag layer, mostly the 12.9-inch iPad at full resolution): the drag stays on its own page,
  clamped; no ghost. Read in the code, not forced in an e2e.
- A rotation or pinch mid-drag: slotAt returns null on a changed layout, so the drop stays on its page; the ghost keeps
  its old place until the drop. Read in the code, not tested.

## Photos back online, the rest · 联网后照片的余项 (2026-12-16, fix/photo-back-online)
- A note photo is kept on this device only once it was shown online (web/offline-attach.js); a day never opened online
  shows grey offline until the network is back. Reading ahead a day's photos into that copy is a new feature (writing
  freeze). Tried on the mini.
- A photo read that ran past its time limit while the shell still says online (code 'timeout' never flips the Offline
  pill) stays grey until the next offline-to-online change or a reopen: imgRetry runs only on PANet.onBack. Read in the code.
- Chat thumbnails (web/chat-ui.inline.html attach-url) that failed offline are not asked for again when back. Read in the code.

## Nightly handoff 2026-12-20, open points from the review · 夜间交接的遗留点
- web/app-order.js: when move 1 fails and move 2 succeeds, the open that move 1 carried never reaches the node (the app
  no longer jumps back on top, but that open is lost). Fuller fix: build the move body inside the queued function so a
  newer move carries the stale opens first. Also `stale` is in memory only: a reload between the failed move and the
  newer move's answer resends the old open after it (the old bug, in a narrow window). No fail/fail/succeed test yet.
- web/ink-anchor.inline.html: load() now also drops a stroke really in progress when the Bible app rereads the SAME
  chapter (shared-apps/bible/index.html). Rare; under the writing freeze.
- web/pdf-import.inline.html: the Stopped sheet shows a thrown error's message as is (English only beside bilingual lines).
- test/pdf-import-throw-stop.test.mjs copies the sheet harness of test/pdf-import.test.mjs (TODO(R3) there): share it.

## Nightly auto-fix · 夜间自动修复 (2026-12-16, nightly 1216 release)
- The nightly auto-fix failed 3 times with 'touched files outside the checkout' (recurring); the 7 findings were fixed by
  hand. Find the cause (which path the fix agent writes outside its clone, or how the check resolves paths) and fix it at
  the root. Not verified.

## Quiet offline, the rest · 离线安静提示的余项 (2026-12-16, fix/quiet-offline review round)
- GPT review of 3e86f00..a75d2d2 (v5.73.1..v5.74.2), 2026-12-16: the serious item (a save that nothing kept was quiet)
  is fixed in fix/gpt-1216. The rare races and edge cases it found, deferred:
  - #3 A timed-out settings flush leaves the device copy on an old value: web/offline-prefs.js send() retires a part as
    soon as its PUT lands, but keep(node) runs only after the loop, and run() returns early when signal.aborted. An
    offline relaunch shows the old value until the next good read. Fix: keep each landed part in the device copy as it
    lands. Tried locally on the real makeOfflinePrefs.
  - #2 A half-kept sheet Save: keepAccount (web/offline-prefs.js) saves the account part, then each app prompt
    separately. A store that keeps the first and refuses a later one reports "not kept" but leaves name='B' queued;
    _cfgBase is not updated, so changing back to A gives an empty diff and B is still sent. Needs a nearly full
    localStorage. Fix: build the whole pending map and write it once. Tried locally on the real core.
  - #1 A direct app Save can overwrite this app's settings another device changed: saveAppSettings next() (web/index.html)
    does nextPrefs[slug]=prefs from the sheet and applies the sheet's prompt whenever one is sent. Rule a (send the
    prompt only when it changed) covers only the queued path. Fix: carry per-key changes and the prompt change into the
    lane, as queue() does. Pre-existing whole-app write. Read in the code.
  - #4 A server 500 can be reported as a Save kept on the device: the node sends 500 headers, the error body stalls in
    r.json(), the lane deadline wins, lateWrite answers 'timeout', and keepHere returns ok:true, offline:true. Retried (at
    most 6 times) with the slow line shown, so nothing is lost, but the real 500 is hidden. Fix: keep the HTTP status
    and read the error body under its own time limit. Read in the code.
  - Privacy on a shared browser: logout (web/index.html) and swSignedOut do not clear the device stores: the 'pa_attach'
    Cache Storage (data: URLs of private photos and stationery) and the localStorage keys pa_prefs_copy (name, email,
    postcode, prompts, health thresholds), pa_prefs_pending and pa_data_tags. Each is keyed by uid, so another account
    cannot see them in the app, but they stay on the device; the warm note copies in IndexedDB already did. Read in the
    code.
  - The Journal's held-ink retry (heldAdd, HELD_RETRY_MS 5 s) has no limit; with no device store and no node it now
    shows "not saved" on each failed try. Pre-existing retry. Tried on the mini (test/not-kept-e2e.test.mjs).
- The node's profile refusals (web.mjs PUT /api/profile: retain days, email, postcode, country) read English first; the
  device mirror web/offline-prefs.js OPF_FIELD_RULES must keep the same words, so test/zh-first.test.mjs allows those four
  lines. Flip both to 中文 first together (and test/email-ui.test.mjs). Read in the code.
- CI 49914710802 (v5.74.1): webkit phone-friendly-e2e "iPad: shell + every built-in app pass the phone check" timed out
  on page.goto('/') at 30 s once. Not analysed; reproduce with repeats under load.
- Journal boot: a failed LEGACY_PATH read (only on a proven-absent index) still opens a blank, blocked pad with a notice;
  only the list's own network failure uses the calm curtain (listAgain). Rare: the list read just succeeded. Not verified.
- web/offline-prefs.js retry timer also spends its 6 tries while offline (the fetch fails fast); the next reach or boot
  still flushes. Could skip the timer while PAOffline.offline(). Read in the code.
- The shell Settings opened offline on a device with NO profile copy yet still shows role member; Save is safe (only
  changed fields go). Read in the code.
- R3 seam: the sheet's field checks exist twice, web.mjs PUT /api/profile and web/offline-prefs.js OPF_FIELD_RULES
  (the device copy, for an offline Save). test/offline-prefs-writer.test.mjs pins them equal on the real node; one shared
  module both load would remove the copy. Read in the code.
- A settings line (PAOffline told) that combined a refusal and a retryable failure is cleared whole when the retry
  lands; the refusal part was shown once. Read in the code.
- Cross-tab race (review round 4): the settings lane, `wrote` and `flushing` are per page, but the pending map lives in
  localStorage and is shared. Two shell tabs, or a PUT that outlives a reload while a newer value is saved, can land the
  older value last with an empty queue. Needs a server revision check on PUT /api/profile or a cross-tab lock
  (BroadcastChannel / Web Locks). GPT harness only, not tried in a browser.
- Settings lane deadline (review round 5, B4): OPF_TASK_MS (15 s, guessed) is a constant in web/offline-prefs.js, not
  config read at use time. A PUT aborted at the deadline whose body already reached the node may still be written there
  after a newer write; the kept patch re-sends the same value, but the order is not guaranteed (same fix as the
  cross-tab race: a revision check on PUT /api/profile). Read in the code.
- Direct Save 409 / 5xx design gap (review round 4): an app or sheet Save that reaches the node and gets 409 or 5xx is
  shown as a failure and not queued or retried (a queued flush retries those). The user sees it and the sheet stays
  open, so nothing is lost silently, but an older queued value of the same part can still flush later over the failed
  newer one. Read in the code.
- Journal listAgain() (review round 4 note): a successful re-read returns not_loaded and boots again, and calmTries
  resets on that render, so on a flaky node the 15 s retry can cycle without bound. Read in the code.

## CI flakes and speed, the rest · CI 不稳定测试与速度的余项 (2026-12-16, ship of fix/flake-2,3,7 + chore/ci-speed)
Fixed in v5.71.2: note-swipe-replay (product race: swipe timed by Date.now(), now by the event's timeStamp), routed
route.fetch() ECONNRESET at the 6 s keep-alive edge (fresh connection), note-scroll-evict (race pinned; product fix 6f8f801).
Fixed in v5.71.3: ink-paint-e2e '6 !== 0' (product: the shell's same-scale prefs push re-allocated the ink canvas; fix/flake-0),
ink-anchor-host order tests (the clamped 1.5 s save deadline fired on a loaded runner; runApp realDeadlines).
Flakes NOT fixed (each needs its own root-cause task; never skip, retry or lengthen a sleep):
- drawer-row-chip-tap-e2e:158 (WebKit under load): fitRow in web/drawer-tags.inline.html likely measures early and never
  re-measures; the test waits a fixed 300 ms. Not verified.
- revision-update-e2e (boot update check race); note-link test; lazy chat input.
- note-flip-redraws-e2e:165, the spread-turn test: 2 of 20 under heavy Chromium load.
- lang-data-e2e 'two tabs': flaked in CI during the v5.75.1 to v5.76.1 releases. Not verified. (not-kept-e2e now waits for the
  templates read before it cuts the link, v5.79.0.)
- note-scroll-evict-e2e 'flicks across days settle' (3 of 20, Chromium 4x CPU throttle); note-scroll-e2e test 1 (4 of 20
  Chromium, 1 of 20 WebKit). Not verified as product bugs.
- follow() in the Scroll view returns for good when a scroll is not counted (pressAt>=scrollAt, both 0) for a relayout that
  is not deferred (selfMove, a zoom change); start scrollAt at -1 or re-arm follow so the path fails safe.
- Performance: under load the settle run on a finger's pointerdown blocks the main thread 300-700 ms (WebKit, measured).
- Fail on the Mac mini AND on the baseline (machine-specific, not CI): note-ocr-vision 'real Vision', home-ver 'USER FLOW
  owner iPhone 430x932', note-keyboard-lift-e2e:65, demo-signin-link and title-home apostrophe in WebKit; ink-enclosure-e2e (8 of 9)
  and ink-font-reflow-e2e (6 of 6) in WebKit (seen 2026-12-16, feat/cache-p3, same tests fail on origin/main eafbe40).
- Unit job under load (v5.79.1 release, 2026-12-18, full `PA_E2E_SKIP=1 npm test`, 1 of 2 runs): workspace-write-paths
  tests at :89 and :176 failed with ERR_FS_EISDIR from rmSync on a workspace-kid/data path (a link replaced by a directory
  under the shared temp root?), and ci-shard 'pre-push hook: creating main with no origin/main' got no '# pass 2' in its
  child's output. Both files pass alone and the second full run was 0 fail. Not verified.
- not-kept-e2e:107 test 2 (v5.79.1 CI run 50268619288, Chromium shard 1/5, attempt 1; green on the rerun): the notice read
  "My templates could not be read — pictures: a previous version exists — refusing to start blank" instead of "Could not
  keep it on this device". The v5.79.0 fix made test 1 wait for the templates read; test 2 opens its own note and cuts the
  link without that wait, and the stationery pictures read raced it. Fix at its root: the same wait in test 2. Not verified.
- Move to the next day (seen at 1280x800 on a throwaway node, v5.79.1): the "正在移到下一天… · Moving to the next day…"
  flash still shows after the move is done and the next day is open with the items selected; flash() clears only after its
  fixed 2.2 s, and the success path does not replace or clear it (web/note-xmove.inline.html openDay). Read in the code.
Speed follow-ups:
- After the first green main run with ADR 0061, refresh .github/ci-times.json from that run's log
  (tools/gen-ci-times.mjs); the first times are estimates.
- The pre-push tests run only when tools/pre-push.sh is installed as the git pre-push hook in each clone.
Owner-only (repo or account settings; not changed by any agent):
- A second WebKit runner, or a faster one: the mini takes one WebKit job at a time, so two release runs queue.
- Branch protection with required checks, so a red main run blocks the next release instead of being found after it.

## Journal launch preview, known limits · 日记启动预览的已知限制 (2026-12-16, feat/cache-p4, ADR 0060 P4)
- The device peek waits behind the P2 sign-in gate (web/boot-first.js): on a link where the ping is slow the copy shows only after it; loosening the gate for device-only reads is its own change.
- Page turns are refused on the strict copy (the curtain takes every press); turning pages read-only on the copy needs the flip code, which another workflow owns.
- shared-apps/notes and workspace.example/apps/notes carry the index-write guard (kept identical, test/journal-index-dirty) but not the launch hooks: only the owner Journal previews.
- test/boot-first-e2e "sign-out opens nothing" flakes on origin/main too (an /app/owner/probe/ request after sign-out, 1 of 3 base runs on the mini).
- note-ui.inline.html grew for P4 (TODO seam at strictPv): move the preview code (pvHeld, heldInk, strictPv, imgHold) to its own part in a refactor session.
- Journal = Bible note parity: the Bible note gets no launch copy in P4. P3 (feat/cache-p3) draws the verses first but reads the chapter's notes from the node, NOT with `fresh`: the Bible saves the whole chapter object from ANN, so a device copy in ANN would become a save base (ADR 0060 section 2). A read-only device copy of the verse notes would need the P4 kind of strict lock on every Bible write path; its own change.

## Bible opens from this device, the rest · 圣经从本机打开的余项 (2026-12-20, fix/bible-open-from-device)
- With every node answer held alike, the verses come about 90 ms AFTER the ping: the app page itself is the node's (the P1 race keeps the node's page when it answers within shell_timeout_ms), and it arrives with the ping. The gate is no longer in the path (bible-open-device-e2e "c" holds the ping 3 s longer: verses first). Opening the page from the cache while the node is slow is a P1 change, its own session.
- WebKit on the test machine (Playwright, a normal context): the FIRST launch after the warm-up page closed often took about 1 s more for the shell, and its worker missed the Bible cache (chapters asked of the node); origin/main the same (A/B, 2 runs each). Not seen in Chromium; not checked on a real iPad. If an iPad does this, a cold open after the app was closed shows Loading again: check on the device.
- An expired session (not signed out) on a device whose account is remembered: the early-opened Bible gets the public text and this device's place before the ping refuses; the app then closes, as P2 already does. No user data from the node is read.
- Round-2 review notes, left as they are: (1) a reading.json slower than the dwell time (4 s) never moves the page, because this boot's own record is then the newest (origin/main opened John 3 in that case, so no worse). (2) A first run (no place) under an older shell that never answers cf-flags waits ASK_MS + RH_BOOT_WAIT_MS (2.5 s) before reading.json decides; a current shell answers in milliseconds. (3) The late move is cancelled by ANY scroll event, a programmatic one included (only the search-result and step paths scroll, both after a tap): cancelling is the safe side.
- Security review notes (round 3, left as they are): (1) with a second tab still open as the same account, that tab's Bible keeps writing pa_bible_place after the other tab signs out, so "sign-out removes the place" holds only with one tab open; no exposure, because the place carries that account's uid and a signed-out page has no token. (2) test/session-uid.test.mjs reads the remembered uid from storage and does not run web/boot-first.js; the real early open is covered only by bible-open-device-e2e. (3) Its source scan for places that set the session is heuristic: it covers the known writer patterns and has known limits.

## Bible verses before notes, known limits · 经文先显示的已知限制 (2026-12-16, feat/cache-p3, ADR 0060 P3)
- DONE 2026-12-20 (fix/bible-open-from-device, ADR 0060 "Bible opens from this device"): the boot draws this device's remembered chapter at once; the 1.5 s reading.json wait is left only for a first run (no place on this device).
- Switch off (today's order): a ☰ delete re-reads the open chapter with its verses on screen and ANN reset; a mark, note or chat pointer written in that window would save an empty chapter. Not seen; P3's notesWait lock covers it only when the verses were drawn first. Widening the lock to every ANN_LOADING window changes switch-off behaviour, so it waits for its own fix.

## Page turn does not follow the finger, the rest · 翻页不跟手的余项 (2026-12-15, fix/flip-follow)
Fixed on that branch: a spread swipe to another day now has a live leaf (it waited for the lift). Not changed (feature freeze, palm guard):
- The swipe classifier refuses a finger that eases in: speed is taken over the first 30 px (FLIP_ARM_PX), where a real finger is
  slowest, against FLIP_MIN_SPEED 0.25 px/ms (guessed, 2026-12-07). Eased 1-2 s drags were refused 'flip-refused-slow' in 19-22 of
  30 eased harness drags per landscape config and 21 of 22 in portrait (WebKit and Chromium on the mini; even-speed drags 3 of 45): no leaf, no turn. Measure real fingers in the owner's Pencil log
  ('flip-refused-slow' with its speed) before changing it; a later decision point (say 60 px) would read an eased finger faster.
- With Slide, or iOS Reduce Motion and no style picked, a spread swipe still has no live leaf and turns at the lift (spreadWait).

## Self-hosted runner on the mini · 迷你机上的自托管运行器 (2026-12-14, ci/webkit-on-mini, ADR 0059)
- The runner runs as the owner's admin login. Outside pull requests are OFF (pull_request_creation_policy=collaborators_only)
  for that reason. BEFORE re-enabling them: move the runner to a dedicated non-admin user on the mini (no admin rights, no
  access to the owner's home, keychain or ssh keys), re-read ADR 0059, then switch back per its "Who the runner runs as" section.

## Ink pieces still open · 笔迹缺块的余项 (2026-12-14, fix/ink-missing-strokes)
Fixed on that branch: findings 1-7 of the 2026-12-13 ink-loss investigation. Not fixed (feature freeze: each needs its own fix):
- Not proven on a device: whether iPadOS sends a buttons-0 pen move inside a contact (finding 1), a lift past the last move
  (5), coinciding dot samples (4). The owner's Pencil log counts of 'hover-in-contact', 'hover-other-id', 'hover-ends-stroke',
  'new-pen-id' and 'late-start' from one writing session would confirm or clear them.
- Finding 8: the Journal Scroll view refuses a pen press while the column is stale or a day opens (web/note-scroll.inline.html
  route()); lay out on the pen's pointerdown instead, and say so (bilingual) if a press is still refused.
- Finding 10: verse ink drops a whole stroke on pointercancel (ink-anchor onCancel); keep it when it has 2+ points.
- Finding 11: the app-bar handle (.paab-handle, top 120x44 px) takes strokes that start there; shrink it to its pill.
- Verse ink shows nothing for a dot until the lift (onDown draws no live dot), and appends a SAME-id buttons-0 move to the
  stroke as a point (onMove reads no buttons). The pad does neither. ink-anchor.inline.html is at its 300-line budget: split first.
- R3: test/ink-paint-e2e.test.mjs and test/reading-history-e2e.test.mjs boot the Bible with their own copies; move them to
  test/helpers-pen-replay.mjs startBible/openBible in a refactor-only session.
- WebKit, pre-existing on main 567cce38: ink-enclosure-e2e and ink-font-reflow-e2e fail 6 tests each (Chromium-only suites,
  not in the webkit-ci job). ink-paint-e2e failed twice in WebKit (painted box null), each the first run after an edit, then passed every rerun. Read in the
  code, not reproduced: the same cause as its '6 !== 0' flake, fixed 2026-12-16 (the shell's second prefs push re-sent the same
  fontScale; ink-anchor's relaid() for it re-allocated the canvas, and its late frame left an empty repaint, box null).
  2026-12-20 (fix/bible-first-scroll-ink): the same two files fail the same 14 of 15 in WebKit on v5.86.1 and on the branch
  (tried on the test machine); all 15 pass in Chromium. Not fixed there.
- Bible first scroll, iPad (2026-12-20): the iOS Simulator (iPad Pro 13", landscape, Romans 8 synthetic ink, finger drags)
  shows no frozen frame inside a drag on v5.86.1 or on the progressive load, so large-canvas tiling and the touch
  listeners were NOT reproduced there; the Simulator runs on the Mac's GPU. Only the opening differs (v5.86.1: two 398 ms
  freezes, branch: at most 133 ms). Confirm on the owner's iPad; if steps remain, profile tiling there with the Web Inspector.
  Known limit of the progressive load (read in the code, counted in test/ink-paint-progressive.test.mjs): each slice's
  PAInkFrame.places() still runs handwriting() over ALL groups, which reads every inked line's text once (no Range rects).
  If a profile shows it, cache handwriting()'s result per load.
- Bible first scroll, after v5.86.2 (2026-12-20 review of fix/bible-first-scroll-ink): repeated scroll steps on a real
  iPad were not reproduced anywhere (Simulator, WebKit on the Mac, the test machine); confirm on the owner's iPad after this release.
- Test gap 1: reverting the banded drawing (each slice redraws the whole canvas region) passes every unit test and
  bible-ink-firstpass-e2e, yet drew 17,982 pieces instead of 972 (tried on the test machine). Fix: bound p1.passDraws
  above in the e2e (for example `<= 2 * total`), or count strokes drawn after drain() in ink-paint-progressive.test.mjs.
- Test gap 2: removing the POINTS cap per slice fails no test (SLICE_MS binds first; the unit test sets SLICE_MS=0).
  Pin it with a unit case that sets SLICE_MS large and POINTS small.
- R4: PAInkPaint.surface() in web/ink-paint.inline.html is about 102 lines (budget 50). Seam: progress, slice, drain and
  unitsOf into their own block (a TODO in the code names it). ink-anchor.inline.html is at exactly 300 lines: split first.
- Not covered by a test: the real Next/Previous buttons (the e2e calls goChapter, the same load() path) and a full page
  reload after a save. The re-load e2e checks the canvas at the end of the load task, not the frames after it (a
  per-frame probe on the test machine found 0 missing strokes).
- Matches main, not from the branch: a font-scale change (the shell's prefs message) leaves 66 to 128 strokes off for
  exactly one frame, because relaid() repaints in the next animation frame (tried on the test machine, both trees).

## Single WebKit CI failures, not analysed · 未分析的 WebKit 单次失败 (2026-12-13, IME swipe flake fix)
Each failed once in a webkit shard today and passed on rerun; nobody has read its log yet. Reproduce with repeats under load.
- note-scroll-rest-e2e "a fling started while a day opens": setup timed out at 30 s.
- note-scroll-slow-e2e "a fast fling over 20+ pages" (Chromium shard 5/5, CI run 50397157601 on v5.79.3): the CONTROL
  failed, 13 pages in all 240 frames (the fling never reached the top, so the view moved less than asked, not a page
  write). Not caused by v5.79.3 (it changes no Journal code, read in the code). On the test machine 10 of 10 pass on
  98e519a and 10 of 10 on 490252ac; in CI it is the only such failure in the last 20 failed runs (of 60). Seam: log
  st.scrollTop against want per frame in the CONTROL message, to see whether the runner dropped scroll writes.
- note-scroll-evict-e2e line 45 (the view/counter helper): timed out waiting for the day to open.
- note-scroll-evict-e2e "a memory full by BYTES is left alone too…".
- note-spread-keep-e2e "a zoom to one page ends when the page turns…".
- note-phone-e2e "iPhone: the pen toggle…".
- "three notes" Scroll view case (note-scroll-days-e2e or note-scroll-paper-e2e; check the run log for which).
- note-text-style-touch-e2e "iPhone Body to Title".
- test/helpers-note-link.mjs openJournal: `await window.PANotesBoot` waits on nothing (no code sets it; 6 suites use it), so a note's open is only a guessed 300 ms; give the Journal a real "open done" signal and wait on it.

## Background work after an open · 打开后的后台工作 (2026-12-13, Bible chapter cache + Journal leave fix)
- DONE 2026-12-18 (fix/bible-nav-scroll): a save, a notebook save and an ink add read only their own key range; only the
  timer's, the boot's and a page show's full sync still read every row (test/local-save-scope.test.mjs). Left: that full
  sync still reads every row's text; a uid+dirty index would end it (a store version bump).
- Bible Next / Previous (2026-12-18): a Pencil tap on #ch-end now presses the button (the ink layer and guardInk never see
  it). Proven with dispatched pen events in Chromium and WebKit only; check once on the iPad that a Pencil tap turns the page.
- The Journal's idle fill still reads from the node every note the device's warm set (offline.warm_files, 40) does not
  hold, on every Journal open (a fill read no longer re-downloads a note it holds, and no longer churns the warm set).
- Every online boot re-fetches the configured app pages (Notes, Bible) through the worker, release or not
  (web/sw-client.js swPrefetch); they change only with a build.
- Not proven: the owner's "Bible verses sluggish for a while after open" was not reproduced on the Mac or the Simulator.
  Ask for a Pencil/perf log from the iPad after this release before changing more.

## Phone typing view after a pop-up · 手机输入视图 (reviewer, 2026-12-12) — known limit
- A finger tap that only opens a bar pop-up (style list, colour, link) and is then dismissed leaves the typing view open with no keyboard until Done or a tap on the text (web/note-phonetype.inline.html focusout). Before the fix it closed and lost the selection, which was the bug.

## Ink latency · 笔迹延迟 (ink plan release 1, 2026-12-11) — deferred
- Predicted tail（预测笔尖）: getPredictedEvents exists in WebKit (checked in Playwright WebKit), but a predicted segment must be erased on the next event and the live ink canvas is incremental. Needs a small overlay canvas for the tail only; measure on the iPad first (Pencil log `il`).

## Journal Today row + one date per day (GPT review r3, 2026-12-08) — known limits
- A list open started while Today's save is in flight can, in a rare order, lose to Today (the same pattern as a page turn, edge.go). Fix both together: a navigation token taken at request time.
- Scroll view: two notes created on the same day each get a date label on their first page (pre-existing; one label per calendar day would need the day grouping in plan()).
- Scroll view: a horizontal pan on a zoomed page leaves the date / page-number labels at the last layout offsets until the next layout (pre-existing for the right label; the left date uses the same mechanism).

## Journal continuous book · 连续翻页 (owner spec 2026-12-07) — deferred
- Read-ahead is DISPLAY-only (v5.48.8): the copy is shown read-only and replaced by the real read before ink or save.
  A pen stroke during that read is not taken (the "Opening…" curtain holds the pointer); an mtime/etag in the data
  reply would let a fresh copy unlock at once instead of re-reading.
- A finger swipe at a note boundary switches at the first ~20 px of horizontal move; reversing the drag cannot undo
  it (within a note the drag settles on release). Seam: a live two-note drag needs the neighbour's first page rendered.
- A blank page left open past midnight and inked the next day is dated when it was opened (blankAt), so it lands on
  the earlier day (also across New Year). Seam: stamp blankAt at the first ink when the book is on.
- PAYearBook.isEmpty strips tags, so a blank book page holding only text-free markup (an empty checklist, a rule) is
  not saved until it gets ink, a picture or a word.
- PRE-EXISTING, every Journal note switch (list open too, GPT review r2): PANote reload() flushes, then replaces the
  notebook even if that flush failed. A book flip now refuses after a failed save, but text typed during the slow
  save itself can still be lost if the second flush fails. Seam: reload() aborts before applyScope on a failed flush.
- Race (GPT review r3, cap reached): a list open pressed while a book flip waits on the same outgoing save can be
  overtaken by the flip (the flip's note opens instead). No data is lost (both switches flush first). Seam: one
  navigation token shared by openEntry and PAYearBook, taken when a switch starts.
- note-yearbook-e2e skips on Jan 1-2 (no earlier days in the year to seed); the auto-hide test could run then. Seam: split it out.

## Demo activity timeline · 演示动态 (ADR 0045, 2026-11-30) — known limits
- An app page on the demo is public (no app cookie there), so its `open` is counted for the app's owner whoever
  loads it: a crafted request (or a link preview) can add opens under a member id, at most once a minute per app,
  up to `activity.per_person_per_day`. Same for the usage counts. Fix needs the demo to carry a viewer on /app/.
- lib/demo-usage.mjs dropUser returns before clearing its one-minute open memory when `demo-usage/` is absent, so
  right after a delete + fresh sign-in the usage count may skip one open the timeline records.
- With `usage_retention_days: 1` a visit after UTC midnight prunes yesterday's usage rollup before the morning report:
  the email then lists yesterday's timeline but zero counts (the timeline keeps 2 days; the rollup does not).
- People → Activity filters the newest 300 visits node-wide; a quiet member's older visits show only in the report.

## One language setting · 界面语言 (ADR 0048, 2026-11-26) — known limits
- Switched automatically: "中文 · English" text nodes and title/aria-label/placeholder/alt everywhere (shell + every
  app page), the shell's `<b>中文</b><span class="en">English</span>` pairs, and PAHome's own two-line tiles. NOT switched:
  - a pair whose English half contains 中文, or a string with more than one pair in it ("作者 X · by X · 3 个旧版本 ·
    3 old versions", web/settings.js shared rows) — it stays both; write one pair per text node;
  - app pages' own `.en` markup (the pairing runs in the shell only: an app's `.en` class is the app's business);
  - text inside the chat logs (#log, .pac-log) — "Loading… 加载中" and the load-failure line in web/chat-ui.inline.html
    stay both by design (the log is skipped);
  - NEW_NOTE_LABEL "New Note 新笔记" (web/note-ui.inline.html, web.mjs): it is a saved title, so it is data, not UI;
  - user-typed text that happens to read "中文 · English" outside the skipped areas (inputs, textarea,
    contenteditable, #log, .pac-log, [data-pa-lang-skip]) is switched too — add data-pa-lang-skip where it matters;
  - the server's own bilingual error strings (`error: '... · ...'` in web.mjs) are switched only when the page
    puts them into the DOM as one text node;
  - the note's T-tool placeholder picks its side when the tool opens; a flip while it is open shows on the next open.
- An app frame has no storage: before the shell's first prefs post it shows the device language (one frame).
- BILINGUAL_APPS (lib/ui-lang.mjs) is bible + sunday-study; other scripture apps opt in with meta.json "bilingual": true.
- The job resolver asks (web.mjs resolvePrompt) return structured JSON, not prose, and carry no language line.
- The demo's inline "登录后获得回答 · Sign in to get an answer" button lives in #log, so it stays both.
- R3: the weekday names ('日一二三四五六' / Sun..Sat) are spelled in web/chat-ui.inline.html listDay and web/index.html
  schedText; one shared helper when either is next touched. (lang-gaps review)

## Skins · 外观皮肤 (ADR 0051, 2026-11-30) — known limits
- An app page paints Classic until the shell's first {pa:'prefs'} post on frame load (one flash on a non-Classic
  skin); a server-side hint (the skin in the frame URL) would remove it.
- Colours an app hard-codes (not --bg/--card/--text/--accent…) stay as they are under every skin.
- The choice is per device (by design for now); an account-wide default would go in profile like lang (ADR 0048).
- GPT round 3 (cap reached): the home Stop arrow is white on --danger, under 3:1 on Teen (#ff6b6b) and Pro dark
  (#ff7b72), as in Classic dark; Teen's third tile's 14px English line is ~4.1:1 at its #db2777 end.
- The status-bar theme-color metas stay as they are (iOS standalone viewport rule), so the phone's top bar does not
  follow the skin.

## App reply listeners and the sender check (GPT review 2026-11-28)
- The shell-injected components (web/broker.inline.html PA.req and the PAChat / PANote / PAStore / photo / print /
  settings / app-prefs listeners) accept {pa:'res'} only from their parent. Apps that still carry a hand-written
  listener (workspace*/apps/*, shared-apps/*: bible, notes, tasks, longevity, …) do not: another frame on the shell page
  could answer their guessable ids first. Fix per app by moving it to PA.req (superelf.md "Use PA.req"), not by patching.

## Ink on other fonts · 换字体后的手写 (fix/ink-reflow GPT review r1, 2026-11-25)
- A font-size preference change on an open chapter now re-measures (memo keyed by font) and an enclosure accepts a font ratio up to 0.6, but an e2e at +20% to +40% still leaves some ovals at today's placement on some widths (the row breaks differ beyond the +/-3% tries); the font-independent anchor (character under each corner of the box) is the real fix.
- MIN_LINE_S (0.6) lets a wide iPad line's writing run past a phone column; the canvas width is the text's scrollWidth, so the overflow is clipped, not scrollable.
- Cost: a memo miss lays up to 7 hidden copies per candidate width; runNow measures each enclosed character on every reflow. Not yet measured on an ink-heavy long chapter.
- Untagged old ink and the 中文-first line order (11-24) is not handled; the shared old-ink line choice may put verse 6's writing over the 中文 line.

## The way back to an app's chat · 回去的路 (fix/askai-survives, 2026-11-25)
- lib/app-postcheck.mjs pageWipeProblems is a text heuristic: an alias (`const b = document.body; b.innerHTML = …`) or a runtime error on load is not seen; a headless load check on the node would catch both (the shell ⋯ and the <html>-hung Ask AI button are the backstop meanwhile).
- Ask AI mount upgrade (GPT review r2, 2026-11-25): a page saved with the older body-hung mount keeps it, even after an edit (ensureAskAi leaves an existing mount alone), so its own body redraw still removes that button; the shell ⋯ (Change this app / Undo) is the way back there.
- No check yet that a control the reply names (e.g. "Year view") exists and changes the page; the real-model self-test is the only reader of screen vs reply.

## Publish sheet edge cases · 发布面板边角 (GPT review round 3, 2026-11-25, cap reached)
- web/publish.js watch()/go(): a status reply after goHome/openApp or a newer preview can still open a sheet (preview replies are guarded by popGen/openSeq; status notices are not).
- web/publish.js open(): pressing 发布 clears the sheet's click handler, so ✕ · Close does nothing while the request is pending, and stays dead if it rejects.

## App faces after home v2 · 新首页后的应用面板数字
- `faceAge`/`faceHtml`/`FACE_FRESH_MS` in `web/index.html` and the `.ecard .face` CSS (index.html, shell-look.css) are unused since home v2 moved faces to the chips row; delete them with their tests in `test/app-face.test.mjs`.
- The chips row shows a face value without its age, so a stale count can look live; port the age rule into `PAHome.chips` first.

## Change this app · 改这个应用 (ADR 0040, Phase 1 shipped 2026-11-24)
- A pending 改 · Apply id is bound to user + slug, not to the app's revision: delete-and-recreate or an edit in between still lets the old plan apply; a wrong-user try burns a known id first (GPT review 2026-11-24, deferred: rare).
- undoOutside can move aside a file another request created at a path the agent only tried (denied) to write; and an outside file changed despite the CLI rules is named, not restored (GPT review 2026-11-24, race).
- Done is said on the frame's load event: a service-worker cached page or 503 offline page also fires it; verify the saved revision (GPT review 2026-11-24).
- App chat change summary: a quoted line is clipped to 160 chars BEFORE scrubPaths, so a clip that cuts a workspace path leaves a fragment (GPT review r4, 2026-11-24; rare: app source rarely holds the node's path). The line count is the first-to-last changed span, not a true diff.
- Member app chat: no vision (an attached screenshot is told "describe it in words"); one quota charge covers up to two Claude calls on Apply; replies skip the shared reply-language rule; its Apply reply now says only "changed — see below" and the server's diff summary follows (2026-11-24).
- A server-side busy answer to 改 · Apply leaves the button disabled though the id is still valid (it is consumed only after the busy check); re-enable on a failed turn (GPT review r2).
- The confirmed turn's session becomes the next question's resume: its context carries over (permissions do not) (GPT review 2026-11-24, accepted).
- Demo guest app chat edits (ADR 0042 §3, 2026-11-25): Undo is the typed "undo" only (no 撤销 button; the demo refuses /api/apps/<slug>/undo); the app reloads APPLIED_RELOAD_MS after an applied reply, closing its chat; a guest's own page can post turns to its own chat (same page, same guest, Apply id still needed); the shelf fork-first path does not apply (demo apps are the guest's own copies). GPT review r1 (2026-11-25), deferred: the fixed reload can close the chat mid-typing; ensureAskAi treats any PAChat call text in a script as a mount, so an edit can leave a page with a dead Ask AI; the write and a rollback are not crash-safe as a unit (owner/member lane too); an Apply reply can still overstate what the new code does (WORKING_RULE asks; nothing checks).
- Phase 3: member Publish as PR with their own token (plan "Phase 3"); needs the owner's OK for per-user token storage.
- Nightly review run + "审核一下 · Review now" (plan "Review"): a second model reviews the day's edits; not built.
- Inline check "loads headless" is only a script compile (lib/app-edit.mjs): runtime errors are not caught; a real headless load needs a browser on the node.
- The one-edit-per-app lock is in-process memory: fine for one node process; it resets on restart.
- The panel stops non-shell messages with a capture listener (web/app-edit-panel.html); apps' own broker listeners (broker, chat-ui, photo-ui, app-prefs) still accept a sibling frame's forged reply — a source===parent check there breaks ~40 unit harnesses that post without a source; fix harnesses + guard in one change.
- A turn during which the app's data changed is said, not blocked (the open app saves while the agent works); corrupt data is caught only when the app itself changed.
- The owner panel runs the full agent on app files that may come from a member's shelf app (a fork): prompt-injection risk the composer already has; Phase 2's no-tools lane could be offered for forked apps.
- Own-bar long-press needs navigator.userActivation (Safari 16.4+); older engines refuse the press (fail closed).
- PASnap: inner iframes are blank; :hover / live scroll inside sticky layers drawn at rest; real iPad Safari not yet checked (Playwright WebKit draws it).
- Undo walks back through edits; there is no Redo button (the replaced copy is kept as <stamp>-undo in .app-versions).
- Pre-existing, seen while testing: test/member-plain-lane-e2e "owner ticks Agent tools" fails on origin/main too (checkbox click does not change state); WebKit app-own-bar-e2e "Journal pen stroke" fails on origin/main too.

## One chat per app · 一个应用一个对话 (ADR 0042, shipped 2026-11-24)
Owner decisions (defaults applied, change any by saying so):
1. Content apps (Bible explain, Journal summaries, notes) keep their in-page Ask AI — applied: yes.
2. The owner also taps 改 · Apply before a change — applied: yes.
3. Real iPad check of the screenshot taken when the panel opens (PA_SNAP) — needs the device.
3a. App-chat screenshot freshness (web/app-edit-panel.html PA_SHOT_FRESH): staleness is counted on the app frame's `load` event, so in the moment a self-navigating app shows its new page before `load` fires (slow resource), a send still carries the previous picture (labelled with its time). GPT review round 3; capped. Also needs a real iPad/iPhone: camera tap, the time label legibility on a 50px chip, and PASnap under iOS WebKit (desktop WebKit draws it).
Follow-ups:
- Generic apps' Ask AI button → the one chat: the shell takes {pa:'shell',type:'app-chat'} (web/app-edit.js
  fromAppChat); apps (or PAChat.fullscreen for non-content apps) still need to post it.
- Shelf app → fork first inside the panel (members today copy the app, then open their copy).
- Demo guests: the panel stays off on the demo; they change their own apps through the app maker (caps charged).
- The Apply turn shows as 「改 · Apply (<id>)」 in the user bubble; a nicer label needs a PAChat display hook.
- GPT review leftovers: a Stop during a member's Apply does not cancel the model call (the page may still be
  written; Undo restores it); the member lane writes index.html only, so a rename in meta.json is dropped; the
  stored plan puts the user's request before the shown plan, and a very long request can crowd the plan out.
- Pending plans are in memory: a node restart forgets them (re-ask, tap Apply again).

## Verse ink: handwriting frame leftovers (GPT review 2026-11-22, web/ink-frame.inline.html)

- Circle round words (followEnclosures, 2026-11-22): on another width a closed big stroke is re-anchored
  to the characters whose middle lies inside it, and line-frame writing chained to it within NEAR moves
  with it. Known limits: only CLOSED single strokes (an open bracket or underline is not re-anchored);
  the written width must be on record (a ww/fw in the chapter that re-measures the stored run width) —
  a chapter with no line-frame writing and no ww keeps the old placement; unrelated writing touching
  the circle within NEAR is taken along with it.
- Writing more onto a line whose handwriting is already shrunk to fit (a phone) and running past its
  right edge re-shrinks the whole block on lift, so the new stroke lands a little left of where it was
  drawn. Fix: solve the stroke's frame offset against the post-commit scale.
- Old records: erasing the last whole-line stroke next to old letter-pieces sends those pieces back to
  their word anchors (they no longer classify as writing).
- Two short underlines drawn within 1.5 s and under 16 px apart count as writing (no shape test).
- Old letter-pieces that reached into the Chinese line (3 of 316 strokes in Romans 7) sit on that
  line's frame, not the English line's, so on another width they part from the sentence.

## First-use tips · 首次提示
- The 8 tips are pinned at source level and the component runs for real in test/tips.test.mjs; no
  host-level fake-DOM run of each tip on the Journal/Bible pages yet, and none seen in a browser
  (ADR 0030 requires one before the rule counts as met). (first-use-tips)
- tipsSeen in the Settings JSON box: a Save made with the dialog open drops a tip dismissed meanwhile
  (the box is the whole prefs object, same as every other key). (first-use-tips)

## Pane chrome · 面板控制
- Escape (rail close()) hides docked panes but leaves a floating window up; close() could hand it to
  the chrome too. (feat/bible-panes session 1)
- Float / drag / resize not yet seen in a browser or on iPad hardware; covered by test/pane-chrome.test.mjs
  in a fake DOM only. (feat/bible-panes session 1)
- Bible top bar: Note / Ask AI toggles + their tips sit in the over-budget host (TODO(R4 seam) there);
  move them into a Bible top-bar block when the host is split. (feat/bible-panes session 2)
- Bible top bar on a phone: the two labelled buttons wrap to two lines under 600px; not yet seen in a
  real browser at 375px, so the nav may still crowd beside ⚙. (feat/bible-panes session 2)
- Pressed state follows PASplit onToggle/onClose; a floating pane closed by the chrome is assumed to go
  through toggle() (it does today); no browser check yet. (feat/bible-panes session 2)

## Journal stationery · 信纸
- Cancel during the layout check, narrow race: when a background() refresh already has templateJobs() in flight
  at the Cancel click, its list still shows the job as ready and done() has cleared `current`, so that one loop
  saves the cancelled design (web/stationery-studio.inline.html refresh). Fix: remember acknowledged job ids in
  background() and skip them. Read in the code by the reviewer, not tried. (nightly 2026-12-28)
- The template index merge (web/stationery-ui.inline.html setIndex) reads back after writing because the host has
  no conditional write; a write by another device between the read-back and the next read is still possible. The
  root fix is the If-Match conditional write noted under reading ribbons. (nightly 2026-12-28)
- A `sanitize()` re-check cannot be stopped while it runs; the deadline is checked between checks
  (about 35 ms at 300 KB on a Mac). Bounded, not interruptible. (simplify, R13 round 5)
- Work units are not time (a unit costs 0.01-0.6 µs by walk); the 150 ms deadline is the real
  bound. Re-tune `WORK` only if real designs start hitting the deadline. (simplify, round 5)
- `refused`, `fixture` and the `perCall` mutant are copied in stationery-simplify-deadline and
  -budget tests (R3); move them to test/helpers-stationery.mjs. (simplify, R13 round 5 review)
- Compact SVG prompts: 1.8x faster, blind-rated worse (2.9 vs 3.9). Kept on branch
  `feat/stationery-compact-svg`, not shipped. Delete the branch or retry with a better prompt.
  (design speed)
- Old Design-with-AI conversations still hold a long Claude session; a normal chat message typed
  into one could hit the 1M-context error. New design turns run fresh. (1M-context fix)

## Notes · 笔记
- Note search does not index the Bible's older plain-text annotations (`notes[k]` strings, not
  notebooks); decide whether to migrate them into notebooks or add a string source. (note search p1)
- Note search highlight: typed-text marks need the CSS Custom Highlight API (iPadOS 17.2+); a
  fuzzy typed match and a Chinese query matched by bigrams apart are not marked; photos transcribed
  before phase 3 carry no picture index, so they show no rectangles until the page's pictures
  change. Reveal is not drawn while the pad is hidden (width 0). (note search p3)
- Note search: `PANote.reveal` is the third component glued into note-ui (plog, reveal); the glue
  block is the R4 seam named there. (note search p3)
- Drawer tag chips refresh with the list, not when the save hook reindexes a note: a tag typed a
  moment ago appears after the next open / ↺ / wake. A `note-indexed` push, or a re-ask after the
  2 s hook, would close it. The Transcript panel lists every page of the note rather than scrolling
  to the current one. (note features A+B)
- Summaries: the Bible's saved summary is not bound to its thread (the chat scope is the verse) and
  its rows show no ✨; month-map progress shows on the sheet, not in the rail; the confirm line names
  the lane at confirm time and cannot see a chooser change made in the rail afterwards; the drawer's
  summarize hook is the third glue line in buildDrawer (tags, pins, summary) — the R4 seam named
  there (buildDrawer → web/drawer-ui.inline.html). (note features E)
- Bookmarks: the ★ filter is not remembered across a reload (the sort is, via app-settings); the
  Bible's general-note row (`__gen`) cannot be bookmarked; superelf.md names the `notes-list` kind
  but not its row shape, so `pin` is documented only in the plan. (note features D)

- Journal font leak (annotation-anchoring.md §4 i+ii shipped): device check still pending on BOTH
  iPads — open the same note, open the page settings sheet on each, screenshot the "Device 设备"
  line and the ink/text alignment; a remaining difference is §4 items 2-4. (journal-font-leak)
- openAi pref (now `appPrefs[slug].openAi`, set in ⚙ Settings, 2026-11-12): the shell re-pushes it to
  the open app after a save, but a change saved on ANOTHER device reaches an already-open app only on
  its next iframe load (no server push). The Bible host never auto-opened a note's chat, so its row
  changes nothing there yet (kept: one rule for both PANote apps). printInk/noFlip: a pad change still
  reaches another OPEN app only on its next load. (ai-notes-on-open)

## Backup · 备份
- No alert when a nightly backup fails; check the Drive folder for a fresh date. (backup)
- rclone's shared Google client ID retires during 2026; set up our own client ID before uploads
  fail. (backup)
- Branch `feat/node-backup` (the first, overbuilt design, ADR 0013) is superseded by `backup.sh`;
  delete it. (backup)

## Model review · 模型评测
- The jobs tick is serial (web.mjs `tickRunning`): while a model review runs (minutes), reminders
  and other jobs wait. A Mac asleep at 03:00 catches up on wake and can delay that morning's
  reminders. Run long jobs off the tick. (model review)
- A job file that pins a lane id no longer in `chat_models` is not refused at load (`loadJobs`
  passes no lanes); its research call then sends `model: undefined`. (model review)
- An operator `claude_args` with `--mcp-config` gives the review's grader those MCP servers back:
  `--strict-mcp-config` keeps them. Build the grader's argv from an allow-list. (model review)
- Run now gives up in the UI after 5 minutes (web/settings.js); a review can run longer. The row
  then says "gave up" while the run goes on. (model review)
- An Ollama lane with no `model` loads, is not tested, yet counts as a group member: it ranks
  -Infinity, gets replaced, and reviewBrief's changeLines then throws on its missing stats AFTER
  config.json was written. Skip or refuse such lanes before deciding. (model review)
- test/model-review-flow.test.mjs depends on speed (newcomers 5 ms, lanes 40 ms, default
  max_slowdown 1.5): a 60+ ms stall can block nova as "too slow". Set max_slowdown 100 there. (model review)
- pairsOf runs the current lanes first and newcomers last, so an early Ollama blip or 429 burst
  fails only lanes. Interleave the pairs by test, or retry a failed lane call once. (model review)
- Only round 1 checks "no model answered": Ollama down for all of round 2 still records a "No
  change" review and marks the arrivals seen for every_days. Fail the run then (R14). (model review)
- A failed scheduled review is retried up to 3 times the same day, each a full review inside the
  serial tick. Skip the same-day retry for this job, or keep round-1 results. (model review)
- pickRound2 takes the 6 FASTEST clean newcomers on Fast-only quick tests, not the best: a slow,
  strong reasoning model never reaches round 2, so Deep may never be offered one. (model review)
- Any Ollama lane can be replaced, also a LOCAL (non-cloud) model chosen to keep chats on the Mac;
  a cloud newcomer then moves that traffic off the machine. Treat lanes whose
  catalogName(model) is null as never removable. (model review)
- lib/meals.mjs and lib/model-review.mjs each keep their own few-line in-flight guard; one shared
  helper would do for both (separate refactor, R8). (model review)
- visionText (lib/model-review-report.mjs:26) shows "—" for any Vision 0, so a seeing model that
  failed the picture task hides its 0.0. Keep "cannot see" apart from "saw and failed". (review email, R13)
- The "one to beat" role is set by model name across both groups (report:118,124): a model with a
  Fast and a Deep lane is marked in both charts, and the speed chart names no group. (review email, R13)
- When every group is blocked, the summary (report:57) still says "none clearly better than yours",
  though no newcomer was compared. Say "no group could change" then. (review email, R13)

## Jobs from a sentence · 一句话建任务
- The resolver can only pick `research` or `pollen` (lib/jobs/tools.mjs:21), so "remind me every
  Friday at 5pm to call grandma" fails. It should compose what exists (a reminder = a scheduled
  email from the agent inbox, or lib/reminders.mjs) instead of needing a new job type. (2026-10-17
  test; owner: the agent should combine its tools)
- The resolver runs through the full claude CLI (web.mjs:1885): on a failure the model told the
  user to use "/schedule", a Claude Code command. Run it with no skills/tools. (2026-10-17 test)
- A job's briefing is headed "Research · 研究", not the job's own title (lib/jobs/tools.mjs:44).
  (2026-10-17 test)
- "alert me if pollen is high" ignores "high": the pollen tool has no threshold input the model can
  set (lib/tools/pollen.mjs:113, tools.mjs:25). (2026-10-17 test)
- Chat offers to make a job only for sentences with "every"/"daily", so "alert me if the pollen
  count is high today" is never offered. (2026-10-17 test)

## Leaving an app · 离开应用
- Reopening the same app during the hold (ADR 0018) can read before the held page's chained save
  lands; the new page's next save can then write over the last stroke. Make openApp wait for a hold
  of the same slug. (leave flush)
- `relayChats` is keyed by broker id alone: a chat-cancel from the next app can stop a held page's
  chat that used the same id. Key it by page too. (leave flush)
- The broker names a page by its iframe's `src` attribute; an app that navigates its own iframe to
  another app's URL keeps the first app's slug and data channel. (leave flush)
- Notes (`workspace/apps/notes`, the template and the shelf copy) says "Nothing can await during
  teardown"; on a leave it now can. The owner's copy is live data; fix all three together. (leave flush)
- No suite test runs Notes' real pagehide save through PALeave and the hold (ADR 0018 known gaps):
  run Notes + PANote in the sandbox harness with dispatchEvent and the real broker. (leave flush, R13)
- A held page can still open shell UI (print, confirm, mic, notification prompt) after the user
  left; serve a held page only the save kinds if an app ever does that on pagehide. (leave flush, R13)

## Backup of extra folders · 额外备份
- A listed extra folder that turns into a link, or a path step that is a file or unreadable
  (lstat ENOTDIR/EACCES), fails the whole night instead of skipping that folder
  (lib/backup-extra.sh ~50). (backup_extra review)
- The unencrypted per-folder tar copies stay in TMPDIR after a SIGKILL (backup.sh ~74). (review)
- The node's own excludes (./web.log, ./bible-data, ...) are not anchored: bsdtar matches them at
  any depth, so same-named paths in extra folders are dropped too. (review)
- A stale ./backup-extra left inside the node folder (an old "kept" restore) is packed beside the
  staged one and merges into the box on the next restore. (review)
- No test runs backup_extra with a remote (rclone) backup_dir, the live Drive setup. (review)
- A pause/resume program that hangs is cut off after 120 s; superelf's own folder is still one tar,
  so a file deleted mid-read there still fails the night (as before). (review)

## Agent lanes · 智能体通道
- test/agent-confinement.test.mjs "EVERY agent lane is resolved through agentArgs" fails on main
  since the model-review merge: web.mjs `modelReviewJobs` `ask` passes its `args` to `runAgent`
  raw. Route it through `agentArgs`, or list it in the census as a reviewed exception. While it is
  red it guards nothing: a new raw spawn site would pass unseen. Fix it before the next change that
  adds one. (app lane writes nothing, R13)
- An operator's `--settings` with `permissions.allow` (claude_args, fast_args, member_args) still
  reaches an app lane; `laneArgs` strips flags, not settings. Measure a blanket `Edit`/`Write` deny
  on the app lane on the real CLI, then add it. (app lane writes nothing, R13)
- Four member workspaces hold old private copies of Tasks (not in git) that ask the agent to
  write, which no lane allows now. Replace them with the current Tasks, or delete them.
  (app lane writes nothing)

## Note links · 笔记链接
- The open-url gate reads the app's NAME (`open_url_apps`, default notes and bible): an app written
  under one of those names opens links too, e.g. a family member's agent building "a notes app".
  Tie it to the app's origin instead (forked from the shelf Journal or Bible, with its hash). (R13)
- A family member on the shelf Journal or Bible is refused until they fork it, and the refusal
  "This app cannot open links" gives no next step. Say "fork it to open links", or let shelf
  copies of the listed apps through. (R13)
- The held-frame and wrong-uid refusals are pinned by a source match only; test/helpers-shell-broker.mjs
  lacks frameUid, LINK_APPS and UID, so open-url cannot run there. Add a shelf-`notes` case and a
  held-frame case. (R13)
- `open_url_apps` set to a non-array silently means the default; turning links off needs `[]`.
  Untested. If /api/apps fails at boot, Journal links say "cannot open links": the wrong reason. (R13)
- The URL prefill narrows the selection only inside one text node: across nodes (a rich paste, a
  bold part) the field fills but the brackets get linked too, and Cancel restores the narrowed
  selection, not the one dragged. LINK_LOOKS takes "node.js" or "file.txt" for an address (it only
  fills the field). (R13)
- A rich paste keeps links, and the comment that says otherwise is wrong; editing and removing a
  link bypass the execCommand undo stack. (R13, first round)
- Check on the real iPad: a finger tap on a link opens it, the Pencil never does.

## Apps built by the agent · 智能体建的应用
- PA.req (web/broker.inline.html) is on every page, and test/broker-helper.test.mjs guards the
  COMMITTED apps. An app the agent writes into a workspace is not scanned until it is committed:
  add the same two checks (own broker call, event read as reply) where the app lane's build ends,
  so a bad app is reported before the owner opens it. (web.mjs is over budget: it needs the
  app-page builder seam, lib/apppage.mjs, first.)
- Move the 21 apps in the census to PA.req and shrink the census to nothing; each copy is the defect.
- Build time (owner, 2026-10-28: "we also need to reduce the building time of the apps").
  MEASURED on the Matrix Conf build (Sonnet lane, Claude Code transcript 064cbfce, 232 s wall):
    research, 3 tool calls (websearch + 2 fetchpage)      22 s   10%
    planning (one thinking block, 3,299 tokens)            57 s   25%
    writing index.html (ONE Write, 9,954 output tokens)   126 s   54%
    checks + final answer                                  18 s    8%
  The file is 25.8 KB, of which 17.0 KB (66%) is the 72-talk schedule the model RETYPED from the
  page it had just fetched: ~85 s of the 126 s is data going through the model's mouth twice.
  The contract is NOT the cost: the 29k-token prompt is cache-read, first token at 2.6 s.
  Output tokens are the cost (21.5k out, ~80 tok/s). The site has a machine export
  (cfp.2026.matrix.org/.../schedule/export/schedule.json, 226 KB in 1.4 s; .ics too).
   CUTS, biggest first (1 and 2 SHIPPED 2026-11-02 into superelf.md "Building web apps",
   test/contract-build-cost.test.mjs; not yet re-measured on a real build):
  1. Data by tool, never by tokens: tell the agent (superelf.md "Building web apps") to look for
     a JSON/ICS/CSV export or write a parser, save the data to the app's data file with a tool,
     and have the page load it with PAStore/PA.req. Saves ~85 s of 232 (37%) on this build and
     scales with data size; the code alone is ~40 s to write.
  2. Updates edit, never rewrite: the second turn ("Update", 140 s) found nothing to change yet
     re-Wrote two whole files (40 s + 33 s) and spent 42 s loading a skill + resuming. Contract:
     change an app with Edit; a whole-file Write is for a new file only.
  3. Planning (57 s) and research (22 s) are the model's judgement and the site's speed; leave.
- Matrix Conf put its component markers in <head>, so PAChat ran before the every-page helpers; moved
  to the body by hand. Say in the contract where the markers go, and let the sweep check new apps.

- PANote select tool: selMove marks a moveDrag as `moved` on the first pointermove, with no jitter
  threshold. A finger tap that wobbles a pixel becomes a move (pushUndo + a 1 px shift) and the
  tap-selects-the-top-picture branch in selUp is skipped. Add a SEL_TAP_PX dead zone before `moved`.

- scan-detect: a dark slide whose text runs onto the wall (or the photo clips the slide) has no
  four-sided outer edge, so pass 2 returns null (inset fallback). Seen while writing the bezel-guard
  test, 2026-11-09. A three-sided quad completed from the photo border would frame it.

## Bible verse marks · 经文高亮
- Touch range selection: on iPad a long press on a word starts iOS's selection AND the explain
  long-press; decide which wins on device (a modifier, or explain only on the verse number).
  (verse marks)
- A verse renumbered by a BSB revision keeps its marks under the old number; detect by quote
  across neighbouring verses. (verse marks)
- A mark-only verse opened from the ☰ row opens an empty pad; a tap on the row could instead
  scroll to the verse and select it. (verse marks)
- A whole-verse mark has no quote, so its ☰ preview is empty; the listing could read the verse from
  the corpus (lib/bible.mjs) at a cost per listing. (verse marks)

## Important notes in summaries · 重点与链接 (note-important)
- Refs ([n] → note) live for the session: a summary thread reopened after a reload shows plain [n]
  in the rail (the saved note keeps its links). Persisting them with the conversation (a `refs`
  member beside `label`/`scope`) would close it.
- A circle is judged by its bounding box: a line whose centre falls inside the box of a loop drawn
  around the line above counts as circled. A point-in-polygon test on the stroke would be exact.
- A highlighter stroke over a word or two does not mark its OCR line (the unit is the line, the rule
  ≥ 50 % of the box). Word boxes from the tool would allow a per-word rule.
- The Bible's onLink is pinned in source, not run: the row open needs the chapter loader and the
  rail, which the app harness does not stand up.
- A deleted note keeps its links in summaries; the host shows its own "not found" outcome.

## Summary fixes · 总结修正 (summary-fixes, owner review 2026-11-11)
- A Selected summary's title carries its date span, not the `(3 notes)` count (the preset button has
  the count); titleOf(period) knows no count.
- The back pill hides only on its own tap or when a link opens the summary note itself; a drawer open
  after a link tap leaves it showing until tapped. A host call to PASummaryRefs.hideBack() on an
  ordinary open would close that.
- (summary-keep-runs) A link label cuts a run title at 40 chars, so the run time is usually cut off in labels
  (the drawer row and the note title keep it).
- (summary-keep-runs) A by-id update still writes the Journal entry through loadNote/writeNote while the pad may
  hold that note; the pad's reload flushes only a DIRTY notebook (as before for the follow-up's quiet save).
- A year's month ref reads `[2] 2026-10` (the group's title is the month id); the saved month note's
  human title would read better, but the ref is built before the rows' titles are consulted.
- (summary-polish) The Bible host's quiet follow-up save does not reload a summary note open in its draw
  view (the Journal's does); the block is on disk and shows on the next open.
- (summary-polish) chat-ui's attachment line says `saved to workspace/<path>` although the CLI's cwd IS the
  workspace; the lane's own list (attachmentPrompt) names the right path. Drop the prefix in its own change.
- (summary-polish) The Verify panel's Claude calls (startAssess → resolveSystemPrompts without {agent}) still
  carry the fast-lane guard; check whether the panel needs it before changing.
- (summary-polish) A link label without its day keeps its title words when a month summary's text is read
  into a year turn (stripRefs matches the `· YYYY-MM-DD` tail only).
- A summary thread's label is written when the thread is made ("This week · 本周 …") and never
  re-worded; a week later the list still says "This week" for that week (the date range is exact).

## Claude sign-in（Claude 登录）
- The watchdog's briefing rides the daily model-check job, so a sign-in that expires right after
  the 06:00 run is briefed the next morning; the chat reply says it at once. A probe on each
  failed chat turn, or a shorter job interval, would close the gap. (claude-auth-resilience)
- The real CLI's api_retry lines (`error_status:401`) are not parsed; the result line is enough
  today. (claude-auth-resilience)
- The fallback sends the Claude lane's history block to Codex even when the conversation already
  has a Codex session (a replay); the chooser's own Codex lane sends only the message.
  (claude-auth-resilience)

## Self-update and versioning · 自动更新与版本 (auto-update, ADR 0026)
- The shell's own main chat (the rail outside any iframe) is not asked before a self-reload; only
  the open app is (PABusy). A streaming main-chat turn could be cut by an update; the reply is
  saved server-side, so nothing is lost but the live view.
- The poll does not back off when /api/build fails (node down, offline): it asks again on the next
  visible/15-min tick, which is cheap but not silent in the console.
- N counts first-parent merges to main. A fast-forward or a squash merge is not a merge commit
  and does not move N; the merge script always merges `--no-ff`, so today this does not arise.
- `/api/build` and the footer compare whole strings: an edit to web/note-ui.inline.html alone
  (the `note <blob>` half) also triggers a reload. Intended today — PANote is the code most often
  fixed — but it means an uncommitted edit on the node reloads every client.


## Offline-first app (owner, 2026-11-11) · 离线优先
Case: away with no network at all; the iPad is alone. Today nothing loads (and the self-update's
no-cache HTML makes a cold reload fail). Scope to design BEFORE building (after the Bible anchored
ink session): service worker caching the shell + Journal + Bible app pages and the Bible text;
notes written to on-device storage (IndexedDB) and synced to the node when reachable; a visible
"Offline · 离线, saving on this iPad" state; conflict rule for a note edited on two devices while
apart (last-writer-wins per page + keep the loser as a copy, to be decided); search / summaries /
transcription wait for the node. Also: shell fallback to the Mac's local name for the
home-internet-down case. 3–4 sessions. Plan: docs/plans/offline-first.md (decided 2026-11-11).
Session 1 (SW + bundle + srcdoc route) is on branch offline-first. Leftovers from it:
- The iPadOS probe (does the worker serve the sandboxed iframe's navigation?) has run only in the
  harness, both routes; the real device decides which route it takes. Record it in the PR.
- The srcdoc route gives the app page its CSP by a meta tag (lib/offline.mjs withCspMeta); the
  `sandbox` comes from the iframe attribute. Not yet checked on a device that the Bible deep link
  (`location.hash` #b..c..) is unused on that route — the shell never sets a hash today.
- A worker-side bundle failure (offline with the same build) and a prefetch stop (cap, failure)
  sit in PASW.status() only; the state line that shows them is session 2's.
- The Bible corpus is refetched on every build (cache per build, ~7.9 MB): one background pass
  after each update. Copying unchanged chapters across builds would need a corpus version — later.
- The shell boots offline from localStorage (pa_uid, pa_apps); conversations, family apps and the
  profile still fail quietly offline (their loaders own their errors as before).
Session 2 (write queue + warm set + state line, web/offline-client.js PAOffline) leftovers:
- (Done, session 3: web/offline-sync.js drains in seq order, entries before the index, rule A via
  web/offline-merge.js, rows dropped on 200, a 4xx/5xx on the line with tap-to-retry, superseded
  paths dropped, PAUpdate's shellBusy reads PASync.inFlight(); `Syncing · 同步中` while it runs.)
- PANote shows no offline badge on its save pill: a queued save answers {ok:true,offline:true} and
  the pill goes green as for a normal save; the state line carries the word. A badge is a PANote
  change (web/note-ui.inline.html, over budget) — decide in session 4's polish.
- The browser's `online` event flips the line to online before any node answered; the drain's
  /api/build check (session 3) sets it back to offline when the node is still away.
Session 3 (sync + rule A, web/offline-sync.js PASync, web/offline-merge.js) leftovers:
- An app open while the drain merges a note it has in memory still holds the pre-merge notebook;
  its next save overwrites the merge (the node's .bak keeps it). The drain could post
  {pa:'reload-note'} to the open page, or PANote could re-read on focus — session 4 decides.
- A note deleted offline while the node kept its index row: the index merge keeps the row when
  the other side changed it; the entry file is a tombstone, so the Journal opens it blank. Minor.
- The shell registers the drain as busy through PAUpdate's shellBusy (the shell has no PABusy; that
  is the app-side answerer). The ↺/bar tap after a deferred update refuses under a drain since the
  review of 2026-11-11 (updateReload); the plain ↺ before any update is deferred still reloads.
- A note deleted from the list without ever being opened on this device has no base: the entry
  tombstone then loses to the node's file (unknown whether it moved), while the index merge drops
  the row when the node left it alone — an orphan entry-<id>.json on the node, invisible to the
  Journal. Fix candidates: the Journal reads the entry once before tombstoning (gives the base), or
  the drain treats a tombstone whose index row went as deliberate. Review 2026-11-11, finding 2.
- A save queued UNDER the POST and a cut-off cleanup together: the re-queued mirror row has no
  `prepared`, so the next drain merges v2 against the node's merged v1 as before (one conflict copy
  of v1's loser may repeat). Two faults at once; the .bak on the node keeps every version.
- The copy page's heading is a `<p><b>` line inside the loser's pageHtml (a page has no title
  field); PANote's sanitizer keeps both tags. Not checked on a device yet (session 4's hand proof).
- lib/appdata BACKUP_KEEP_RATIO re-checked by reading: maybeBackup only decides whether to demote
  the previous file to .bak; the merged write itself is never refused by it.
- A worker/bundle failure and a prefetch stop (PASW.status().error) are still not on the line.
- Index merge: a pin toggle (Journal onPin, workspace/apps/notes/index.html) does not bump the
  entry's `updated`, so a remote pin loses to any local metadata change on that row (and vice
  versa) in mergeIndex. Fix: onPin stamps e.updated=Date.now() (both workspace and
  workspace.example copies), or mergeIndex's onBoth ORs the `pin` flag onto the winner.
- The in-memory IndexedDB in test/offline-queue.test.mjs covers the request/transaction surface
  offDb drives; a real iPad (private mode: open() throws; storage pressure: QuotaExceededError on
  put) is the hand proof in session 4.
Session 4 (home-node fallback, web/offline-origin.js PAOrigin, lib/local-origin.mjs, ADR 0029):
- OWNER HAND TEST — the real-device proof (R6), not done by any session; record the result here:
  1. Node settings → set `Home-network origin · 家中网络地址` to the Mac's local https name with
     the port (the one the iPad already trusts); `Public base URL` must be the public name. No
     restart. Open the shell on the iPad from the home screen once, online (this remembers both).
  2. Airplane mode on. Open from the home screen: the shell and Journal open (cold, cached).
     Write one page in Journal; the pill goes green and the line says `Offline · 离线 — saving on
     this iPad · 1 to sync`. Open Bible, read Genesis 1 (prefetched). Search / summaries / AI say
     `Needs the home node · 需要家中节点`.
  3. Airplane mode off: within a minute (or on a tap of the line) the line shows `Syncing`, then
     clears; the page is on the Mac (data/notes/entry-<id>.json updated).
  4. Home internet down (unplug the router's WAN, keep Wi-Fi): write a page; `Offline` again; tap
     the line → `Home node · 家中节点` for a few seconds, the page lands on the Mac. A further
     save goes straight to the Mac. Plug the WAN back: nothing changes until the next queued save.
  5. Two-device conflict: edit the same page on the Mac and on the iPad while apart; on reconnect
     the note has both — the loser as `Conflict copy · 冲突副本 (…)` page.
  6. Private-mode Safari and a full iPad are the two failure cases: a save answers `This iPad is
     full · 本机存储已满 — not saved` / works without a queue; note what the pill shows.
- The base stays on the home name for the session once switched: the drain asks /api/build only
  when something is queued, so the public name is not re-checked with an empty queue (by design,
  plan §6 "for the session"); the next queued save after the home name goes away brings it back.
- Only `api()` follows the switch: the main chat's EventSource/upload paths and PAUpdate stay on the
  public name — chat is a node kind anyway (greyed), uploads too.
- CORS `vary: origin` is overridden by send()'s `vary: accept-encoding` on gzipped answers; both
  are no-store JSON, so no cache can mix them — cosmetic.
- The admin settings row is a plain value field; a local name the iPad's trust store does not hold
  fails silently in the fetch (reachable → 'local-away'); PAOrigin.status().last says so in the
  console, the line does not.

## CI portability · 跨平台 CI (branch ci-portability, from run 42978822886)
Fixed on the Mac with the same injection CI uses (NOTE_OCR_PLATFORM=linux, spawnSpec platform:'win32',
CI=true); only the next Actions run can confirm these on the runner itself:
- windows: `runTool` with a `cmd` that is a DIRECTORY must give `ocr_spawn_failed` (test/note-ocr.test.mjs
  "the child's env…"): spawnSpec now hands an extensionless absolute path back unresolved and
  note-ocr runs it without a shell; the spawn error's code on Windows (EACCES/ENOENT/UNKNOWN) is
  reported as it comes, but the branch `typeof err.code === 'string' && err.syscall` is assumed.
- windows: the fake compiler in "ensureBuilt: a binary proves availability…" is now a .mjs run
  through node; `fs.utimesSync` on the source and the per-process build cache are the same code,
  but the mtime resolution of the runner's NTFS temp dir was not measured.
- windows: model-review-route "a grading failure through the real route" now expects spawn ENOENT
  on an absolute claude_cmd that is not there (how:'absent'); Node's message on Windows is assumed
  to begin "spawn <path> ENOENT" — the test only pins /Could not start/.
- CI_TIMING_FACTOR 5 (1,000 ms) was chosen from the measured 240–780 ms; if the runner is slower
  still, raise the factor in test/helpers-platform.mjs, do not delete the pin.
- uploads/pages/ (ADR 0027): a summary's rendered page PNGs are named by ink hash and reused, but
  a page edited many times leaves its old renders behind; nothing cleans them up yet.
- Summary follow-up (ADR 0027): the second, quiet saveNote writes the block to the note file without
  reopening it; a summary note still OPEN in the pad shows the block only on its next open, and an
  unsaved edit of that open note flushed later would overwrite the block (pre-existing reload-flush
  order). A pad-side "pull page 0 if clean" would close both.

## Anchored ink on the Bible text · 经文上的手写 (branch bible-anchored-ink, phases 1–3 done 2026-11-11; pen sheet on bible-pen-tools)
- KNOWN LIMIT (plan §3 b, ADR 0028): ink does not re-wrap. A shape whose characters sit on two rows (an arrow from
  v3 to v7, a bracket down the margin, an underline that wraps) is anchored at ONE end and keeps its shape; the other
  end lands wherever the new wrap puts it — it SKEWS on rotation, rail drag and A-/A+. Confirm on the real iPad that
  this reads acceptably; the fix if not is per-row stroke splitting (one anchor per row), its own session.
- No ✎ toggle shipped: the Bible has no ✎ fab; the Pencil inks, a finger scrolls/selects. Add one only if the owner
  asks after the device check (PASettings extra or the fab bar; `enabled()` is already the gate).
- The device readout (`Device readout · 设备读数` in the ⚙ sheet) is to be screenshotted on both iPads (11" and 13",
  portrait and landscape, rail open/closed, A- and A+) — plan §5 for the Bible; pending like the Journal's.
- Erase is the pen sheet's eraser tool and undo (the scrub gesture was removed 2026-12-19). Safari exposes no Pencil
  double-tap event to a page, so there is no double-tap eraser. `ERASE_HIT` is a component constant with an
  `attach({eraseHit})` override, not yet a config tunable.
- The ☰ list and `/api/notes` do not count `ANN.ink`: an ink-only verse has a dot in the chapter but no
  row in the list, and deleting a row leaves its ink. The dot is pinned; the row is not.
- `PAInkAnchor.attach` is one closure well over R4's 50 lines (state shared by capture, anchor, erase and
  reflow); split seam: the pen-capture handlers into a `capture(ctl)` helper, the bucket into its own block.
- Pen sheet (PAInkPen, 2026-11-11) leftovers: (1) the sheet closes only by tapping its button again (no outside-tap
  or Escape close); (2) the eraser removes on lift, not live while dragging; (3) the three size points and the
  highlighter fractions are component constants (`SIZES`), derived from the pad's scale, not config; (4) the button
  sits over the list's bottom-right corner and can cover the end of a line when the text is scrolled under it;
  (5) the drawer's prefs chain (web/chat-ui.inline.html `prefs.set`) sends `set-app-settings` WITHOUT `systemPrompt`,
  which the shell reads as "clear the override" — a drawer sort/group tap wipes this app's prompt override. PAInkPen
  re-sends the override; the drawer should too (its own fix session). The two chains are separate, so a drawer
  write and a pen write within one round trip can still lose the other's key; one shared app-prefs chain is the fix.
  (6) Untested on device: the button position against the fab and the split rail on both iPads.
- A stroke whose characters sit on two rows takes the Range's union rect; a shape spanning two lines
  follows ONE end (plan §3 b honest limit) — confirm on the real iPad that this reads acceptably.
- Untested on device: Pencil on an overlay above `#verses` vs Scribble (plan §6).

- (research-quality) The follow-up's writer runs two Claude CLI calls per research item (question, synthesis) under the
  shared MAX_CONCURRENT gate; with 5 research items a busy node may queue them behind chat turns. Measure on the
  node; if slow, let the question step ride the fast lane (`cfg.research.question_writer`) — not built.
- (research-quality) Bullets ask for ~25 words but are capped at 200 characters; the model sometimes writes 30.
  Tighten the guide only if the owner says the lines are long.
- (research-quality) The judge proof ran once on one synthetic case; a small fixture set (EN / 中文, practical vs
  spiritual to-dos) would make the quality claim broader.
- (open-tool) A stored notebook with no `id` gets a fresh one from sanitize() on every load, so a same-note
  refresh of such a legacy note counts as a new open and re-picks the tool by content. Fix by keying on the
  host's scope if it is ever reported.
- (open-tool) test/note-open-tool.test.mjs runs the rule and applyOpenTool lifted from the engine; no fake-DOM
  harness boots the whole Note() closure yet. A real-browser check (helpers-note-link.mjs, Playwright) of
  "open summary → click → no stroke" would close that gap.

## Chat turn order · 对话轮次顺序
- Status: plan items 1-4 shipped. 1-2: lib/convo-lock.mjs, web/index.html convoIdWait. 3-4: superelf.md
  "App build rules" (PAStore, `not-found` = first run, no `<form>`, mandatory self-check) sent by
  appContract with the PAStore API; lib/app-postcheck.mjs flags a `<form>` tag in apps a turn
  wrote (the `not_found` scan was removed: note-page-image answers that code). Re-run 4-app e2e (sonnet, throwaway node with workspace/CLAUDE.md): 4/4. Still open: item 5
  (repair existing generated apps on the live node), item 6 (stream-json into a running turn). (chat-turn-order)
- The contract now sits 35 chars under APPEND_SYSTEM_PROMPT_MAX in the worst case
  (test/agent-prompt-argv.test.mjs BUDGET). The next superelf.md growth in a sent section must trim or
  move text first, or raise the cap with a Windows argv re-measure. (chat-turn-order)
- The post-build scan is a regex over the markup with comments and script/style bodies removed (known
  limit: a form built at run time is missed). It warns only, never edits. (chat-turn-order)
- The self-check is prose the agent follows; nothing loads the app in a browser after a turn. A headless
  load + one save round-trip on the node would be the stronger backstop. (chat-turn-order)
- startAssess saves the conversation detached, after the turn's lock is released; a Verify result
  landing while the next turn runs can still be overwritten by that turn's save. (chat-turn-order)
- The lock is in-memory: a restart mid-turn forgets the queue (turns are lost with the process anyway).
  (chat-turn-order)
- The client hold shows no label while it waits for the first send's convo line (normally < 1 s); the
  server's queued status appears once the held send goes out. (chat-turn-order)

## E2E setup (real browser) · 端到端测试设置

The `*-e2e.test.mjs` files drive real Chromium via Playwright (not a dependency of this repo).
Without it they now FAIL (R14), not pass as `# pass 0 / # fail 0`. To run them:

1. Point at an installed Playwright: `PA_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs`.
2. Its browser build must be cached. If you see `Executable doesn't exist ... chromium_headless_shell-NNNN`,
   the cache holds a different build: run `npx playwright install chromium` from that Playwright's
   project (~150 MB), or set `PLAYWRIGHT_BROWSERS_PATH` to a cache holding build NNNN.
3. To skip on purpose (CI's unit job does): `PA_E2E_SKIP=1`. Each skip carries a reason tag (test/helpers-skip.mjs) that CI checks.
4. One engine only: `PA_E2E_ONLY=chromium` or `webkit` (other suites skip as `[other-engine]`). CI's `e2e-chromium`
   job runs the whole suite that way on ubuntu; `e2e-webkit` runs the iPhone suites in WebKit on macOS.

- [ ] 2026-11-18: with a real browser, 6 e2e tests fail on main (hidden until now by the silent skip):
  note-link-e2e.test.mjs (5: Link apply/finger tap/phone strip/edit-remove/pasted URL — timeouts
  waiting for the popup "page" event and assertions) and note-photo-multi-e2e.test.mjs (1). Fix in their own session.

- **App sandbox: self-navigation (2026-11-21).** `sandbox allow-scripts` + `connect-src 'none'`
  blocks fetch/XHR/WebSocket, but an app iframe can still navigate itself (`location = 'https://…?d=…'`),
  which is a network request carrying data. Consider `navigate-to`-style limits (not widely supported),
  a shell-side `load` watcher that kills a frame leaving its origin, or `frame-src` on the shell. Found by
  gpt-review of the landing page; the page now claims only "blocked from fetch, XHR and WebSockets".

## Public demo · 公开演示 (final gpt-review of feat/public-demo, 2026-11-21)
- Two tabs opened before either has the cookie each create a visitor; a later reload can switch a
  tab to the other workspace. Serialize first boot across tabs (lock + recheck localStorage). (feat/public-demo)
- `save_max_mb` checks the gzipped wire size; a save can unpack up to the normal 16 MiB body limit.
  Bounded by `user_disk_mb` and the disk image, but enforce it on decoded bytes. (feat/public-demo)
- `GET /api/notes` parses every chapter file synchronously with no row or byte cap; bounded only by
  `user_disk_mb`. Paginate and cap. (feat/public-demo)
- No retention: abandoned visitor workspaces stay forever, so `total_disk_gb` eventually refuses new
  visitors. Define an inactivity expiry that removes the workspace, registry entry and sessions together. (feat/public-demo)
- A streaming turn (or a rename that loaded first) can re-save a chat deleted meanwhile. Put delete
  under the same per-visitor lock and re-read after the lock. (feat/public-demo)
- Nightly tar walks a live tree: an archive can hold a registry entry without its workspace or the
  reverse (start re-seeds a missing workspace). Snapshot or quiesce before archiving. (feat/public-demo)
- `streamOllama` drops a final JSON record with no trailing newline (reply reported as cut off). (feat/public-demo)
- docs/demo-node.md step 6 runs `ops/demo/rebuild-demo.sh` from the repo root while step 3 leaves the
  shell in `ops/demo`. (feat/public-demo)

## Demo app maker · 演示版建应用
- A demo visitor cannot delete an app (DELETE /api/apps/ is not on the demo allow-list); at
  apps_per_user they can only edit. Allow deleting demo-made apps once that route is reviewed. (feat/demo-create-app)
- The model's icon is kept in meta.json but the shelf shows no icon (faces need a face.json). (feat/demo-create-app)
- Edit is from the main chat only ("change my app X"); an app's own chat does not carry the marker rule. (feat/demo-create-app)
- /app/<uid>/<slug>/ is readable by anyone holding the URL (the existing public-namespace design);
  a demo-made page holds only what the visitor asked for, but it is not private. (feat/demo-create-app, gpt-review)
- API tokens (users[].token / web_token) are still full-access Bearer keys for every route; scope
  them to the ingest routes (/api/health/ingest, /api/meals/ingest) once each caller is listed. (fix/auth-hardening)
- Login lockout counters are in memory: a restart clears them, and 5 wrong tries lock the real
  owner out too (doubling wait, 1 h cap). Persist + allow an owner-side unlock if that bites. (fix/auth-hardening)
- ops/checks.ps1 Test-Firewall still WARNs about a missing inbound rule when bind_host is the
  default 127.0.0.1, where no rule is needed. Make it read bind_host. (fix/auth-hardening)
- WSL localhostForwarding with the 127.0.0.1 default bind is believed to work (docs/vm-node.md
  step 7) but was not verified on a Windows box in this change. (fix/auth-hardening)
- A process on the same machine can send its own X-Forwarded-For on loopback and so pick its
  login-guard bucket (and churn the 10k-key map). Only matters on a VM shared with untrusted local
  users; fix = read the client from tailscale serve's Tailscale-User-Login header. (fix/auth-hardening, gpt-review)
- setup.mjs (CLI) and a browser setup running at the same moment can both succeed; the CLI writes
  its earlier snapshot. Needs a lock file shared by both. (fix/auth-hardening, gpt-review)
- MIN_PASSWORD counts UTF-16 code units, so 4 emoji pass "8 characters". (fix/auth-hardening, gpt-review)
- Demo Ask AI: a `PAChat.mount(` inside a JS string literal or a non-executable script still counts
  as the page's own mount, so the server adds no fallback button. Parse scripts properly if a model
  does it. (feat/demo-models-ai-search, gpt-review)
- Demo apps saved before marker de-duplication (2026-11-21) are not rewritten: a page that repeats a
  PA_* marker still expands on serve. Bound sendAppHtml's expansion for every page. (feat/demo-models-ai-search, gpt-review)
- The demo model bench scores apps by static facts (compiles, controls, saves, feature regex); no
  headless browser runs in the demo image, so a runtime error after load is not seen. (feat/demo-models-ai-search)
- The Ollama account caps concurrent requests (bench 2026-11-21: HTTP 429 with 3 runs in flight).
  config.demo.json now sets parallel_chats 3 (busy visitors get the bilingual "busy" reply instead
  of a 429); measure the real cap and tune it, or queue. (feat/demo-models-ai-search, gpt-review)
- A searched answer that is itself a marker line streams the raw marker before the saved text drops
  it (model-steered, cosmetic). Hold markers in the follow-up stream too. (feat/demo-models-ai-search, gpt-review)

## Demo sign-in · 演示登录
- Owner: put the scripturetolife.org Supabase anon key (public) in demo.auth.supabase_anon_key on the
  live node; it lives only in bible_app's CI secrets, so the repo config ships it empty. (feat/demo-signin)
- Owner: add https://try.superelf.app to Supabase Auth Redirect URLs. (feat/demo-signin)
- Token bindings are in memory: after a node restart a signed-in tab gets "sign in again" on its
  first AI turn until it reloads (the boot re-sends the token). (feat/demo-signin)
- /app/<uid>/<slug>/ serves a visitor's app HTML to anyone with the URL (pre-existing design: the
  id is a public namespace, data only via the authed broker). For signed-in members the id is a hash
  of the sub and not enumerable; gating app pages per member would need an authed iframe load. (feat/demo-signin, gpt-review r1)
- Shell logout in a stale tab revokes whichever Supabase account is in shared storage (another tab
  may have switched accounts): over-sign-out, fails safe; rejected as not a bypass. (feat/demo-signin, gpt-review r5)
- The sign-in boot/control script is checked for syntax and by server-side flows only; no fake-DOM
  run of the PKCE exchange and refresh yet. (feat/demo-signin)

## Starter apps: GPT-review leftovers (2026-11-21, fix/demo-account-ui)
- productivity-hub: debounced saves have no PALeave flush (leaving at once can drop the last edit);
  clearing a note's body schedules no save; Export JSON needs `allow-downloads` in the app sandbox/CSP.
- allergy: no stale-response guard (a late startup read or older check can overwrite a newer city).
- bible-values: a reflection still in flight is written into whichever value sheet is open now.
- Demo sign-out: after the 4 s deadline the shell reloads even if /api/logout never reached the node,
  so the anonymous cookie can survive on a hung node. Option: on timeout, show "Sign-out not confirmed"
  and retry instead of reloading (GPT review round 3).
- productivity-hub: an idle tab's midnight stats reset can save a stale snapshot over another tab's edits.

## Demo background app builds (lib/demo-build-job.mjs) — GPT review leftovers, 2026-11-21
- A restart after the app is written but before the job record says 'done' reports the build as failed (the app is there).
- If the first job-record write fails, the build cap already charged is not refunded (same as any other mid-turn failure today).
- The chat's Open link uses the request Host header (syntax-checked only); the public node sits behind Cloudflare on one name.
- (round 3) Restart recovery during a held turn: record says failed before its deferred note exists; the shell may refresh too early.
- (round 3) If the terminal record write fails after the success note, a later read adds a contradictory "interrupted" note.
- (round 3) The shell's completion refresh can reopen the chat during a new streaming turn (reply visible again on reopen).
- (round 3) The relative Open-link fallback (odd Host, e.g. IPv6 literal) renders as plain text.

## Private VM node (ops/private) — from GPT review 2026-11-21
- The DOCKER-USER ingress rule is re-added by rebuild-private.sh but not persisted across a reboot
  (until the next rebuild it is absent; 100.x is not routable to the VM's public NIC, so low risk).
- backup.sh archives a live tree (same as the demo): quiesce or snapshot before tar.
- The nightly root backup job reads the checkout's compose file; move a root-owned copy to /etc if
  the checkout ever becomes writable by anyone but the sudo-capable owner.

## Demo sign-in prompt leftovers (GPT review r3, 2026-11-22, capped)
- lib/demo-boot.mjs: a failed sign-in callback leaves an error-only popover open; the pa-demo-signin
  listener's `if(!pop)` guard then does not show the email form until the popover is dismissed.
- lib/demo-boot.mjs: the listener exists only for a page loaded signed out. A signed-in tab whose
  binding is lost or token fails verification shows the server's "sign in again" sentence but no form
  (the minute sync then clears the session and the header Sign in returns).
- test/demo-account-ui-e2e.test.mjs: the peek-bar step cannot tell the transitionend handler apart
  (the shell header behind an app is as tall as the bar); an invariant pin only.

## Flaky test · 不稳定测试
- test/demo-account-ui-e2e.test.mjs "the demo drawer keeps Family Apps…" fails ~1 in 4 runs on main
  too (seen 2026-11-22): the parse-time `#dFamilyDemo` count reads 0, likely the boot reload racing
  the `domcontentloaded` check. Not caused by the drawer home link; fix the race separately.

## Privacy scan (tools/privacy-scan.mjs) — GPT review r3 leftovers, 2026-11-22 (capped)
- Annotated tags are not inspected (tagger, tag message); `rev-list` peels them. Push tags only after a manual look.
- A new ref excludes commits on the destination's remote-tracking refs; stale refs could hide commits. Fetch before pushing.
- bible-data/ is exempt wholesale; exempt only known Scripture blobs instead.
- Sign-in: a 401 without a JSON error shows relayHttpFail's "signed out" text, so the client's own
  "Wrong username or password" fallback is unreachable (the server always sends the reason). (GPT review 2026-11-22)
- Waiting list (lib/demo-waitlist-ui.mjs): the form lives in the demo shell, so a first-time visitor
  from a network over `new_users_per_ip_per_day` (or when `total_disk_gb` is reached) gets the quota page instead of the form, though
  `POST /api/waitlist` needs no session. Fix: a tiny standalone `/join` page. (GPT review 2026-11-22)
- Ink cross-line words (PAInkFrame.clusterOf/shiftClusters): notes written before the bid/rel/ww tag have
  none, so a word split over two lines in them still comes apart in portrait; they are never moved, so the
  original writing stays exactly as written. A word written slowly (more than BURST_MS between strokes)
  across two lines is not tagged either. (2026-11-22)

## Overnight test findings still open (2026-11-23 triage; fixed ones omitted)
- F1-3/F1-6/F5-12/F4-7/F2-05/F3-09: bilingual sweep, 中文 first everywhere; one word for password vs PIN; no raw "role: owner".
- F1-8: demo guest tip offers app-making but AI asks to sign in; typed question not shown; sign-in/waitlist popovers lack title and close.
- F1-9: demo tiles English-only; "live from tasks.md" file-name jargon.
- F5-4: login lockout keyed per IP, so one member's wrong passwords lock the whole family (one home IP) out.
- F2-03: Bible reader has no next/previous chapter (no end-of-chapter button, swipe or ArrowRight).
- F2-06: Bible top bar auto-hides even with a mouse; on phone a selected verse hides Ask AI.
- F2-07: Bible first-use bar tip covers verse 1 / phone toolbar until closed.
- F2-09: changing book logs an unread chapter 1 in reading history.
- F2-11: /app/owner/bible/ opened directly shows bare "not found", not a sign-in prompt.
- F2-12: highlighting a verse adds a "· Note" row in Notes & Chats with no note.
- F2-13: real AI answer quality on try.superelf.app not yet judged (visitor cap blocked testing).
- F3-01: first tap on a Journal header button is lost while the notes drawer is docked.
- F3-02: Print unreachable on iPad portrait (820) with the drawer docked.
- F3-03: AI summary contradicts itself on follow-ups.
- F3-04: summary ref links [1] work only with Cmd-click; no way on iPad/phone.
- F3-05: Ask AI model chip ("DeepSeek · 中文") disagrees with the reply footer ("Claude").
- F3-06: first-use tips cover note text and drawer group headers.
- F3-07: Escape closes neither the row ⋯ sheet nor Page settings.
- F3-08: Page settings shows a developer readout and runs off the right edge.
- F3-10: plural grammar ("1 pages", "1 to-dos"); summarize shows "已选 (0)" while sending 1 page.
- F3-11: drawer row preview joins lines with no space ("#familyRemember").
- F3-12: deleted note text stays in entry-<id>.json.bak on disk.
- F3-13: "Note 笔记" / "Saved · 已存" chips wrap; phone summary row time clipped.
- F3-14: a summary quoting a #tag picks up that tag in the drawer strip.
- F3-15: first shell load prefetches all 1189 Bible chapters; heavy on a phone.
- F4-2: test node "no AI" still runs host CLI lanes; a new member defaults to Claude; replies leak host jargon.
- F4-3: main chat has no stop/cancel while a turn runs.
- F4-4: member home requests notes/bible shelf apps -> 404; 401 /pa-sw-probe on every load.
- F4-6: drawer lists an app twice (Family Shelf and Family Apps); owner's own apps show "by Owner (you)".
- F4-8: phone header truncates "Mara's 管家"; replies show "workspace-mara".
- F5-7: offline Family Apps says "None shared yet." and the title loses the owner's name.
- F5-8: remove member fixed only in part; recheck the full flow.
- F5-9: internal id "owner" shown instead of the chosen username; promote list shows slugs.
- F5-10: activity log is a native alert() with jargon and UTC times.
- F5-14: owner's starter apps (incl. Diabetes) shown to members by default; confirm intended.
- F2-08/F3-INK (ink workflows): Pencil tip shown on phone/over chat; a stray mouse dot became ink.
- test/family-settings-e2e.test.mjs sets up accounts unlike real sign-up; rewrite. Settings not run on webkit/iPad Safari.

## From the integration GPT review (2026-11-23), not fixed in that round
- Notes delete: the live file is replaced before `.bak` is removed (lib/appdata.mjs); a crash between leaves old text, and restore could bring a tombstoned note back. Make the cleanup recoverable.
- Stop (F4-3): Research and GPT (Codex) turns and the job resolver get no cancel signal; the demo allowlist (lib/demo.mjs) rejects `/api/chat/stop`, so demo Stop shows an error. Bind Stop to the running turn's own convo and pass cancel through every provider, or hide Stop where it cannot work.
- Demo guest ask (F1-8): the question is not kept across the sign-in link (new tab / reload). Save it as a draft and restore it after sign-in; extend demo-guest-ask-e2e through the callback.
- Family Apps (F4-6): a shelf app hides every member app with the same slug, even from another author. Match by source account + slug; add a same-slug, different-author control.
- Direct links (F2-11): `/app/shared/...` (the shelf) opened in a tab still serves a bare page; add the shelf case to the redirect, with a browser test.
- Test honesty: bible-reader-e2e direct-link test injects a token (skips the real sign-in handoff); chat-stop asserts the stream ended, not that the process died; setup-modal Escape test uses a synthetic event.

- deploy-vm.sh untars each deploy over the VM source folder, so files deleted in a newer commit stay in the Docker build context and ship in the image (GPT review of fix/vm-revision, 2026-11-23). Fix: extract into a fresh folder per deploy and swap, keeping runtime config outside it.

- Publish (v5.5.x hardening, 2026-11-24) remaining gaps: (1) publish status lives in memory, so a restart mid-CI leaves the owner's sheet with no status (PR stays open on GitHub, the safe state); persist it under data/. (2) The PII heuristic is regex-only (known limits: no names unless in the owner's term files, no non-US/CN phone shapes). (3) The fork refusal trusts meta.forkedFrom, an editable app file; an owner who deletes that field by hand can publish a copy. Store fork provenance outside the app folder (GPT review 2026-11-24). (4) collect/refuseFork lstat then reopen by path: a swap to a FIFO in that window could block the event loop; open with O_NOFOLLOW|O_NONBLOCK and fstat the same fd (GPT review, rare race, capped). (5) Owner-only setup still manual: the fine-grained GitHub token and branch protection on the public repo.

- App prefs: when the ⚙ dialog's extra section's write fails after the prefs saved (the Bible's explain prompt), onSave is not called, so the Bible keeps the old verse order until the next open (GPT review of feat/bible-zh-first).

- 改这个应用 panel: "历史 · History" list with Undo-to-this-version (needs a restore-any-version route + undo of the skipped versions; ADR 0040 addendum 2026-11-24).
- app-history leftovers (GPT review 2026-11-24): (1) `appNotesJson` runs a sync `git` with no timeout on a release-notes cache miss, now also on the app-chat path (web.mjs appTurnFacts) — give lib/vernotes.mjs a timeout; (2) a same-size replacement of a binary or >300 KB file is not reported as changed (sizes only) — compare a hash within the read budget.
- app-history (GPT review round 3, deferred): (3) the runner's 20k cut can drop the end of the facts block (and its closing marker) when a max-length override fills the prompt — budget turnFacts against APPEND_SYSTEM_PROMPT_MAX in web.mjs; (4) listHistory/treeFiles walk and stat every file of all 20 saved versions synchronously — cap the file count or cache per version name.
## Owner alerts (docs/adr/0041) — leftovers from GPT review, 2026-11-24
- A job alert reads only the last 256 KiB of the audit log, and the Activity log reads only the last 256 KiB of the audit log (lib/activity-view.mjs): under heavy routine traffic an alert can drop early. Fix: keep current job-alert state in its own small file; fetch recent critical rows before the routine limit.
- The host action channel has no per-request id: a stale request file left from before a host outage still runs once (fixed, harmless actions; host cooldown applies). Add an id + expiry only if a non-idempotent action is ever added.
- Owner alerts, GPT round 2 (capped rare races): a reload can read `pending` just before the host writes its result, then treat that result as the baseline and show "no result"; correlate by request id if it is ever seen. superelf-health.sh's df on an unmounted data folder reports / (pre-existing): check the mount first.
- Activity log / Undo (GPT review 2026-11-24, not fixed): a fork update (POST app update from the family copy) overwrites the live app without an edit copy, so Undo of the last edit (panel or log) also erases that update, and the edit's diff includes it. Fix: take an edit-history copy before an app update. (feat/activity-log)
- Activity log (GPT round 3, edge cases past the 3-round cap): an app bump (meta.json version) also bypasses edit history, so Undo can revert it; a diff opened during a running edit can include that unfinished edit; an edit kept or rolled back on chat()'s error path writes no app-edit audit line. (feat/activity-log)

## Home v2 (ask-first home) — accessibility leftovers (GPT review, 2026-11-24)
- The update dot on Start/dock tiles is pointer-only; make it a real button reachable by keyboard (web/home-v2.js updDot).
- Family-shelf dock tiles (role=button) nest the Get button, so the tile's accessible name includes "Get"; split the tile and its Get control.
- The one-time ⋯ tip covers part of the greeting on phones until dismissed.

## Drawer sections — review leftover (GPT review cap, 2026-11-24)
- test/drawer-sections-e2e.test.mjs reads the page clock just after the drawer renders; a render and read straddling midnight could still mismatch (seconds-wide window). Fix: freeze the page clock (page.clock) and seed chats from that time.

### Unified app chat — GPT review round 3 leftovers (2026-11-24)
- The member lane drops image attachments (the panel's screenshot); it should say so or pass them.
- Done trusts the iframe load event; the service worker's 503 fallback page still counts as loaded.
- A confirm id is bound to the slug, not the app instance: delete + re-create within 10 minutes reuses it (same user only).
- Text inside an app page can make the planner print [[apply]] on a question; the user still has to tap Apply.
- App-chat jail (ADR 0042 addendum): an outside file that existed and was changed despite the CLI's wall cannot be restored (only named); a file system with no birth time names new outside files instead of moving them aside.
- App-chat jail rollback: a file another request creates at the exact path the agent was denied, during the turn, is moved aside (kept in .app-versions/<slug>/.outside-*, which app delete removes). Rare race; GPT review cap r3.
- Any app-edit rollback (restoreVersion) drops symlinks the app folder had: the snapshot copy skips links (lib/app-versions.mjs copyNoLinks). (GPT review r2, pre-existing)
- test/member-plain-lane-e2e.test.mjs "owner ticks AI 工具" fails on origin/main 413dd6b9 too (checkbox click does not change state).

- Demo sign-in (lib/demo-boot.mjs): two tabs asking for a link at once — the slower OTP reply stores its verifier last, so the newer link fails in that browser (GPT r2, 2026-11-24; rare race, deferred). Fix idea: keep a small verifier list keyed by request time.

- app-edit typed yes (GPT review r1, deferred): a "yes" sent from a stale tab after its conversation was deleted still applies that chat's pending plan (the plan is consumed before the conversation is loaded); and a plan reply that ends with [[apply]] but also talks about tools is offered as is (the backstop only replaces non-plan replies). Both rare; the prompt forbids tool talk.

## App chat self-test sweep — known limits (GPT review 2026-11-24, deferred)
- Earlier screenshots are named to later turns (F9) but not added to the read allowlist of a fresh session.
- The member build prompt's contract says "exactly two blocks" while the turn asks for a sentence first; a model that obeys the contract gets the generic "Changed" line.
- PASnap pins fixed bars in page coordinates; a fixed bar inside a positioned wrapper is shifted by the wrapper's offset.
- The change count is max(removed, added) after an LCS: changes at two places that balance can read lower.

## App chat self-test round 2 · known limits (GPT review r3, cap reached)
- The kept lane-routing status (web.mjs laneStatus, `keep: true`) stays in the log even when that lane returns blank and the one retry falls back to the agent lane; the fallback's own notice is transient. Seam: emit the fallback notice with `keep: true` too, or retract the first one.

## Phone-friendly · known limits (GPT review)
- The full-screen chat (web/chat-ui.inline.html fitKb) and longevity's chat box read the app iframe's own visualViewport. If iOS shrinks only the shell's visual viewport when the keyboard opens, the iframe sees no change and the composer can stay under the keyboard. Seam: the shell posts its visualViewport box to the app frame, and fitKb uses that. Needs a real iPhone with Web Inspector to prove (the keyboard problem was already unsolved after 5 attempts).
- WebKit does not focus a tapped button, so closing the full-screen chat cannot hand focus back to Ask AI after a tap (only after keyboard use).
- lib/app-phone-check.mjs strips HTML comments with a regex: a literal "<style>" inside a script string can keep a later commented-out block in the scan, so its width is flagged although the browser never applies it (GPT review r3, cap reached). Seam: drop <script> bodies before the comment pass.

## Stationery from a photo — GPT review leftovers (2026-11-25)
- Use as background (pre-existing picture panel): a slow upload that finishes after the user switched notes applies the background to the note now open. Needs a notebook identity the picker can check before o.choose().
- templates/pictures.json across two open tabs: each tab writes from its own cached list, so the last writer wins (same as templates/index.json). Writes in ONE tab are now serialized.
- Saved-picture ids (like a notebook's stationery id) may name any upload path in the workspace, not only uploads/. The broker rejects `..` and checks containment; narrowing both rules to the uploads prefix is a separate change.

## Phone-first rule (2026-11-25)
- Phone-first rule: a real browser check for NEW apps from the app maker (render at 390px in headless WebKit, read scrollWidth, smallest font, tap sizes) is not built: Playwright is a dev dependency only, so the node has no browser to run it. lib/app-phone-check.mjs stays a static scan (its known limits are listed there). Seam: an optional check in lib/demo-app.mjs parseApp when PA_PLAYWRIGHT is set.
- Phone hover check edge cases (GPT review r2, 3-round cap): a hide on a qualified selector (`.menu[data-collapsed]{display:none}`) is not seen, and an exact-target reveal later overridden by a hide still counts as a way in. Both make the check pass a fault (never block a good app). Seam: hoverOnly in lib/app-phone-check.mjs; the real browser check above would replace it.

## Publish a copy's change back to its source (owner's repo-app copies built 2026-11-25)
The owner's copy of a repo app now publishes back to it (docs/adr/0039 addendum). Still open: a copy of another
user's app (not in the repo) has no "send my change to its author" path; the line points to Make an app.
- Shelf copy of a 36–40 character slug that collides locally: fork() names it `<slug>-mine`, over the 40-char slug
  limit, so the app list hides it and Publish rejects the slug (GPT review, copy-back). Fix in lib/sharedapps.mjs fork:
  shorten before the suffix.
- Copy-back on a git node (GPT review r3, cap reached): the live shelf IS the checkout's shared-apps/, so a shelf app
  the owner promoted but never committed counts as "in the repo" and copy-back would add it as a new repo shelf app
  (the sheet lists the files). Docker nodes (the private node) read the image's builtin-apps/ and are not affected.
  Fix: check `git ls-files shared-apps/<slug>/index.html` on a git node.

- App chat offer, shared app with the same slug as one of the owner's own apps (GPT review, fork-publish-honesty): the broker sends only the slug, so the server offers 改这个应用 and the shell then refuses the click (the frame belongs to another account). Fix: the relay should name the app's account, and the gate should require it to be the owner's own.

- Journal print, paper changed in the dialog (GPT review, journal-print): the sheet box height comes from the locale-chosen paper (A4 box 291mm incl. top margin). If a user on an A4 locale picks Letter in the dialog and the browser does not scale the CSS layout, the sheet can clip at the foot or spill a blank sheet. Chrome scales to the chosen paper; iOS Safari unverified. Fix if seen: size the box from the smaller of Letter/A4, or a paper toggle beside 打印.
- Journal print, GPT round 3 (cap reached): (a) inkExtent includes photo bounds, so a photo reaching the sheet foot shrinks the note ~3%; pad strokes only. (b) FIXED 2026-11-29 (iPhone print, GPT round 1): a job token on #printRoot; the older request answers 'cancelled'.

## Browser Back (web/app-frame.js) — deferred GPT review edge cases
- An app opened in the instant between Home's `history.back()` and its popstate replaces the entry being left; the ignored popstate then leaves that app open over the Home entry. Rare (needs a tap within one traversal).
- Forward into an app entry after the browser recreated the shell document (no bfcache) shows Home: boot reopens from the update record and the hash, not from `history.state.paApp`.

## Panel windows (ADR 0043) — GPT review edge cases deferred
- A maximised panel window is not modal: Tab can reach the page under it. Consider `inert` on the page while maximised.
- A floating window has no keyboard path back to a dock (Alt+arrow moves it; docking is by drag or the snap targets).
- With both side docks capped (left+right > 60%), dragging a divider outward can first narrow that dock (the cap rescales both).
- PAAppPrefs: if a patch fails during its own re-read, its local overlay stays; a later layout save may carry a stale copy of another device class.

## Core Publish (ADR 0044) — GPT review leftovers (2026-11-25)
- Retry after a partial publish: ref created but PR failed, or CI timed out, gives BRANCH_EXISTS on the next tap; merged-but-unreleased (`merged`) has no resume-at-release step.
- "Live" is matched by version string and stays latched: a later release that skipped this one's timer run, or a rollback, is not reflected. Needs the deployed revision from the self-deploy unit.
- The VM self-deploy timer (ops/private) is outside the public repo: its release-tip CI, revision, health and rollback checks are unreviewed here.
- The render check draws Home only, with a fake empty owner (lib/selfpub/render.mjs): a change visible only inside an app or with real data is not seen. Seam: render the changed app page too. (A copy that adds a shell part IS drawn since ADR 0049; the owner can also open the change with 试用 · Try it.)
- Try it (ADR 0049): the fake profile has no role, so the preview's Settings says 成员 · member; app tiles open nothing (frame-src 'none'). Seam: a fuller fake owner in lib/selfpub/preview-page.mjs, checked against the render check's pixels.
- Try it egress outside CSP (ADR 0049): WebRTC from another realm, DNS prefetch. Seam: Chrome's `webrtc 'block'` once shipped; a per-preview subdomain.
- Self-publish lock heartbeat: the interval is set at acquire time, so lowering selfpub_lock_max_ms below a held lock's beat interval could let it expire (lib/selfpub/lock.mjs).
- API-key refusal on /api/selfpub follows apiKeyBlocked (accounts with a PIN). An owner with no PIN signs in by that key, so it cannot be refused without locking them out; set a PIN to close it.

- Demo admin (ADR 0045), GPT review r3, not adopted: Delete my account removes a whole usage day file
  whose content is damaged (not JSON / wrong shape) rather than keeping it for repair — a damaged day
  is unreadable to everyone already, and it may hold the deleting visitor. Revisit if a repair tool appears.
- Demo admin: an app's Ask AI has no app name (the shell broker sends none), so it counts toward the
  visitor's AI total only. Pass the app slug from web/index.html relay if per-app Ask AI counts are wanted.
## Nightly review (ADR 0046) — stage 2 and known limits
- Stage 2: auto-fix for the findings-only (`fix: "none"`) repos: its own GitHub deploy key (push to a branch only), a PR, CI, then the VM redeploy. Not built; stage 1 reports findings only.
- If a reviewed repo goes private: a host timer (ops/private in superelf-mine) writes `git bundle` of it into the node's data folder (`nightly-review/inbox`), and the job reads the bundle instead of cloning. Not built.
- The scheduler tick waits for the whole run (up to `deadline_min`), so reminders due meanwhile wait. Seam: run long built-ins outside the tick, as a background task that saves its briefing.
- A diff over `chunk_kb` per file is cut and said so; the cut part is not reviewed.
- GPT review r1 leftovers: (a) the Jobs view shows a run whose every project failed as "ok" (job-run is audited after the briefing is saved); the email subject and `nightly-review-failed` audit lines say it. Seam: a job result flag that audits job-failed after saving. (b) Codex's read-only sandbox can still READ node files outside the clone, and a reviewed repo's text could steer it to quote one into a finding (emailed to the owner only). Both reviewed repos are the owner's own. Seam: run Codex with a scrubbed HOME/env and a cwd-only read policy. (c) A superelf fix's render check runs the changed page in headless Chromium before the owner's tap (ADR 0044 behaviour, now reachable from review text).
- `rev-list --max-age` (the first-run window) stops early at a backdated commit; a newer-dated ancestor behind it is not reviewed.
- Background fix (amendment 2026-11-29) known limits: (a) a node restart while the job's publish waits on CI: the next run sets the change aside (discarded, its PR left open; R13 2026-11-29), so a fix whose CI would have passed is not merged. Seam: resume the CI poll from the saved `publish.pr` on start (lib/nightly-review/fix.mjs setAsideInterrupted). (b) The CI follow-up turn is told only "CI was red" (the node reads no CI logs). Seam: fetch the failed check run's summary through the GitHub API and feed it back. (c) The red PR of a failed fix is left open on GitHub for reference; no job closes it.
- Background fix GPT review 2026-11-29 leftovers (3-round cap reached): (a) an unattended publish may not edit existing tests, .github/ or package.json (fix.mjs touchesChecks), but nothing checks that product edits stay inside the findings' files (the request says "change nothing else"; both reviewed repos are the owner's own). Seam: refuse to auto-publish a change touching files outside the findings' files + new test files + docs/, and say so in the briefing. (d) "fixed and released" means the change passed checks and CI, not that each finding was re-checked; an agent that fixes one of two findings gets both called fixed. Seam: the next night's verify pass re-checks last night's findings against the fix commit. (e) The deadline is checked before startSelf; its GitHub calls can open the PR a few seconds past it (harmless: the run's own budget, not a safety bound). (b) Pre-existing in lib/publish/run.mjs mergeAndRelease: required checks are read on the PR head; a main that moves during CI is merged untested together (no up-to-date requirement). Seam: re-read the PR's mergeable state / base SHA before merge, or require an up-to-date branch. (c) A crash between discarding a leftover and trashing its old-flow chat leaves that chat visible (the change is final next night).

## Self-publish render isolation (GPT review 2026-11-26, pre-existing)
- lib/selfpub/render.mjs launches Chromium without its sandbox (cap-less container): checkout JS runs before approval; only routing/proxy contain it. ADR 0044 §2 names it; revisit with a sandboxed launch if the image allows.
- readShell() follows symlinks in web/index.html and inlined parts with no realpath check (the /web/* route has one); a symlink in the checkout could inline host-readable content into a shot. Add the same realpath-under-web check to shell assembly in the preview.

## 分享 · Share by link (ADR 0047) — deferred GPT-review edge cases
- The privacy scan skips files with a NUL in their first 512 bytes (lib/publish/scan.mjs isText): a UTF-16 page is not scanned. Shared with Publish; decode UTF-16 before scanning.
- A crash between the two renames of a re-share (lib/app-share.mjs put) leaves the link with no live snapshot until the next re-share; since the nightly review 2026-11-26 it reads as gone (get), not active, and a failed rename restores the old one.
- A copy someone joined can be shared on by them as a new link (its own per-link and per-creator caps apply).
- Join/collect on the demo trust the workspace apps/ path (demo visitors cannot make links; the owner node uses ownAppDir).

## Nightly review 2026-11-26 — deferred (low, edge cases)
- `PA_E2E_ENGINE=firefox`: Playwright's Firefox rejects `isMobile` in `newContext`, and about ten e2e suites pass it (test/title-home-e2e.test.mjs:31, app-back, bar-gestures, bible-reader, helpers-panel-window, …). Fix once in test/helpers-note-link.mjs (drop `isMobile` for Firefox) rather than per file.
- lib/demo-routes.mjs:256 counts an app "open" for any GET of /app/<uid>/<slug>/ before the app is served, so a 404 slug is counted too. Analytics only; count after the page is served.

- 分享登录 · Share sign-in (GPT review r2, edge case, not fixed): starting Continue with Google replaces the
  PKCE verifier of an email sign-in link already asked for in the same browser. If the visitor cancels Google
  and then opens that older email link, it says the link expired and offers a new one. Fix if seen: keep one
  verifier per method and try both at the boot exchange (lib/demo-boot.mjs).
- 分享登录 · Share sign-in: the email box offers the link only; Supabase's magic-link template has no
  {{ .Token }}, so no 6-digit code can be typed. Adding a code needs the owner to edit the shared Supabase
  template (it is scripturetolife's too).
- 分享登录 · Share sign-in (GPT review r3, edge case): an email-link request finishing in ANOTHER tab while
  Google consent is open overwrites the shared verifier, so that Google return fails (the visitor signs in
  again). Same fix as above: one verifier per method.
- Language switch (GPT review, not fixed): a chat sent from a held (background) app frame takes its bilingual flag from the ACTIVE frame (web/index.html frameLang); carry the requesting frame's app identity through the relay. Placeholder `data-ph` on the note text layer ("点按输入 · Tap to type") is not switched. A profile `lang: ''` reset made on another device does not clear a device copy on this one.

## Self-publish lane lock (found by GPT review of fix/selfpub-stale-base, 2026-11-28)
- lib/selfpub/lock.mjs: a long synchronous git call can block the heartbeat so a live holder in ANOTHER process looks
  expired (its own process is covered by HELD). Older than ADR 0050.
- lib/selfpub/lock.mjs removeLockIf: a reaper STOPPED (not crashed) for more than REAP_STALE_MS between its re-read and
  its unlink is passed over by the next generation, and on waking unlinks the newer lock by path. Needs a lock the OS
  releases on exit (flock / a held fd), which Node core does not offer without a native module (GPT review 2026-11-28).

## 先试用，再发布 · Try first, then Publish (ADR 0049 §5, 2026-11-28) — known limits
- The Publish sheet (web/publish.js `sheet`) is modal in look but does not make the page behind inert. First-use tips
  anchored behind it now wait while it is open (PATips POP_OPEN: any open .cmenu-pop, read in the code; tried in a
  browser only for the demo popovers, test/demo-guest-ask-e2e). Keyboard focus can still reach the page behind it.
  Seam: `sheet()` inerts body children (as web/selfpub-try.js `show`) and its removal observer restores them.
- The "tried" record (lib/selfpub/try.mjs) lives in memory: after a node restart the owner opens Try it once more
  before Publish (the server answers 先试用 · Try this change first).

## Nightly fixes 2026-11-29 (GPT review of the v5.40.3 release) — known limits
- web/lang-switch.js put(): the no-mark repair re-saves the shared `pa_lang` value, which is not per account. Two
  accounts signed in at once in two tabs of ONE browser (no sign-out between, which would clear it): A's late save can
  copy B's language onto A. Seam: record the account with the device choice (`pa_lang` owner) and repair only for it.
- web/lang-switch.js storage listener: it applies through PALang.set, which writes the value it just read back; a third
  write landing between the read and the write could be overwritten. Seam: an in-memory apply in web/lang.js.
- web/lang-switch.js put() catch (nightly 2026-11-30): "no mark left → mark the refused choice" is a read then a write
  of localStorage; a third tab's tap landing between them can be overwritten by the older mark (same class as above).
  Seam: one helper that holds a Web Lock (navigator.locks) around every read-and-write of the UNSAVED mark.
- lib/nightly-review/job.mjs previousFix (GPT 2026-11-30): a drop that loses the race ("left: it changed meanwhile",
  the owner published it) is still listed under Needs you and no longer tracked. Seam: re-read fixStatus after a lost drop.
- web/lang-switch.js put() catch (GPT round 3, 2026-11-30, cap reached): tab A's refused save of the SAME choice another
  tab already saved re-marks it; if a third device changes the account before A reloads, A's reload restores the
  older choice. Seam: a tap generation on the account (profile.langAt) so a mark older than the account's is dropped.
- lib/nightly-review/digest.mjs Needs-you (GPT round 3): a dropped fix left as the owner's ("holds your own earlier
  edits") gets the generic "ask superelf to fix" action beside "publish or discard it". Seam: dropLeftoverFix returns
  { text, kind } and the action is picked by kind.
- web/selfpub.js `tried`: the sheet's Publish button is keyed by the preview hash, not the verified tree, so after an
  Update that keeps the files it can show before Try it re-ran; the server still refuses it (TRY_FIRST).
- lib/selfpub/routes.mjs tryIt: a request with no tree (a page loaded before this release, left open across the deploy)
  still gets a link for the current tree, as before; once old pages are gone, a missing tree can require a fresh preview.
- web/lang-switch.js put(): an older save whose ANSWER is lost after the server applied it (the newer tab's save already
  cleared the mark) leaves the older language on the account; the toast shows, but nothing is pending. Seam: keep the
  mark until a later GET /api/profile confirms the account holds this tab's newest choice.
- Print broker input limits (GPT review, iPhone print round 1; predates that fix): kind 'print' sets each page's `png` as `img.src` unchecked and takes any page count/size. An app can already fetch from its own frame, so no new reach, but the shell should accept only `data:image/png` pages, cap pages and bytes before building #printRoot, and answer a failed decode as print-error instead of printing a blank sheet.
- iPhone print fast path (GPT round 1, unproven either way): when the tap is still fresh (activation live, <=1 s) the shell calls print() from the message handler after the image decode await. If real iOS Safari still shows nothing there, drop the fast path and always use the 打印 · Print sheet on a print() that returns at once.
- iPad print overlap (GPT round 3, iPhone print, cap reached): a second print request that arrives while an earlier job's iPad print preview is still open now turns the print CSS off until the second job hands off, so a printer re-selection in that first preview would render the shell. Before this fix the same overlap swapped in the second job's pages. Needs a second Print tap behind an open iPad print popover; fix if seen: build a pending job in its own detached root and swap it in at hand-off.
- Demo activity report (GPT review round 1, ADR 0045 amendment 2026-11-30), rare edges left: (a) a waiting-list entry sent
  with the owner's `x-superelf-test` header has no test marker, so it is counted in the daily report (and the admin page);
  mark it in lib/demo-waitlist.mjs if the owner tests that form live. (b) The report state is saved after the send: a crash
  or a failed state write between them sends that email once more. (c) The AgentMail client is made at start, as on every
  node: adding the key needs one restart. (d) With `usage_retention_days: 1` the first write of a new day prunes yesterday
  before the report reads it; keep it at 2 or more while `demo.report` is on (said in docs/demo-node.md).
  (e) GPT round 3 (cap reached): the 2-minute send backstop frees the tick but does not cancel the AgentMail request; a
  stalled request that completes later can duplicate a retried email (or reach a recipient changed meanwhile). Fix: an
  AbortSignal through lib/agentmail.mjs (inbox lookup + send), checked right before the POST.
- Owner usage counter (docs/adr/0052, R13 + GPT review 2026-11-30), left for later: (a) idle cutoff: a device left
  on screen (a kitchen iPad) counts all day; input inside an app's iframe never reaches the shell, so it needs the
  broker to forward a throttled "active" ping. (b) Two devices in front at once both count (a day is capped at 24 h);
  replaying a report adds it again (needs the owner's session); fix: per-device interval ids, merged on the server.
  (c) A stay across midnight lands on the new day (at most one 5-minute flush); split at local midnight on the client.
  (d) The activity log waits for the usage fetch (they run together); draw the rows first, fill usage after.
- claims check (lib/selfpub/claims.mjs): "I updated test/a.test.mjs and ran scripts/check.sh" blocks, because a change verb earlier in the clause outranks the nearer context verb (the documented safe side). Now that any folder is read as a path this fires more often; consider letting the nearest verb win. (GPT review round 3, 2026-12-05, not fixed: round cap.)

- Codex runs outside the chat lane and the nightly review (lib/assess.mjs Verify panel, lib/model-review-agent.mjs) still use Codex file tools in the owner workspace (owner-only prompts). Consider promptOnly there too (2026-12-06 review).

- Notes, Continuous book (GPT review r3, 2026-12-07, not fixed): if opening the next day's note FAILS, reload has already set the target id and NB becomes a blank notebook, so the book's `go` reports success and the pad animates a turn onto a blank page. Rare (read failure); fix by having reload report failure and `go` return false on it.

## 2026-12-07 Journal floating toolbar (ADR 0053) follow-ups
- phone-sheet-e2e: the Journal phone-strip tests (strip ⋯ tip, strip layout, bottom sheets, iPad strip) were retired; the floating toolbar replaced that strip. The strip code in note-ui still serves the Bible; give it its own e2e there.
- shared-apps/notes is a stale shelf copy and does not carry `float:true`.

## Journal floating toolbar / cross-date turn (review of fix/notloaded-swipe, 2026-12-07)
- Drawer open during a pending cross-date swipe consumes the shared `edgeTurn` slide (runEdgeTurn checks only "note changed", not which navigation won); losing reloads still run page/editor updates. Cosmetic, rare race.
- Floating ⋯ menu can open behind the iPad keyboard: `nearBar` uses host height, not visualViewport; no visualViewport `scroll` re-place (web/note-float.inline.html).
- ⋯ menu a11y: Escape/outside tap leave `aria-expanded="true"`; no focus move into the menu or arrow keys; Minimise leaves focus nowhere.
- Floating toolbar `maxWidth` ignores left/right safe-area insets (iPhone landscape); subtract `i.l+i.r`.
- `pa:'prefs'` listeners in note-float / settings-rows do not check `e.source===parent`.
- `window.PANoteDevice` global from note-float `attach()` assumes one pad per page.
- R4 split seams: web/note-ui.inline.html (cross-note turn + float branches -> own file); workspace/apps/notes/index.html (read-ahead -> own module).
- WebKit-only fails, pre-existing on origin/main: demo-limit-screen-e2e (refused first visit x2), demo-signin-link-e2e (Google verifier); journal-print-e2e uses page.pdf (Chromium only).

## 2026-12-08 Journal print by date range + v5.49.0 follow-ups
- Journal, wake refresh vs a pending index write (found while testing the date-range print fixes, nightly hand-off 2026-12-08; not fixed): the list's forced re-read on focus / tab return (onRefresh in workspace/apps/notes, workspace.example/apps/notes and shared-apps/notes) replaces S.entries with the index on disk. A re-read that starts before a new note's index write and answers after it drops the new note from memory, and the next index write then saves a list without it (the note's file stays, unlisted). Needs a focus or tab return within about a second of a note's first save. Seam: count index changes (scheduleIndex / writeIndexNow) and have onRefresh discard a read that an index change overtook; one test that promotes a note while a held-back index read is in flight.
- Date-range print holds every note of the range in memory before rendering (page numbers need the total). Backstop: PAPrintRange.MAX_PAGES = 200 sheets (guessed, not measured on an iPad); a longer range is refused with a message, not printed in part.
- The range counts a note by its `created` day (the Journal's own date line), weeks Monday to Sunday.
- R4: workspace/apps/notes/index.html (both copies) grew by the print-range wiring (12 lines) while over budget; split seam: the read-ahead + print wiring into notes/print.js with the drawer rows.
- At 390 px the Text toolbar keeps B I U Aa undo redo; S and link are in ⋯ → 更多格式 (two had to go: nine 44 px buttons do not fit 374 px).
- Text-mode photo double tap: the two-finger guard (note-ui txDown/txTap) has no e2e test yet; synthetic PointerEvents at the photo centre miss imageAt() in the harness, so a test passed vacuously and was dropped (R14). Needs a CDP multi-touch test that first proves a one-finger double tap hits. [GPT review v5.52]
- Print fast path (web/index.html printTapFresh): iOS print() returns at once whether or not the sheet showed, so a fresh tap answers ok:true with no proof; there is no page-side signal. Revisit if WebKit adds one. [GPT review v5.52]
- Keyboard lift: larger test gaps from the GPT review (hardware keyboard, Pencil Scribble, split view) need a real iPad. [GPT review v5.52]

## Journal: no flip arming during a note switch (GPT review r6, 2026-12-08)
`reload()` in web/note-ui.inline.html drops a live drag, then awaits `flushSave()`; a new drag can start during that
await and survive `pull(true)` with the outgoing note's page index. Gate `fingerFlipStart` with a `switching` flag set
for the whole reload (try/finally). Pre-existing race, rare; deferred under the 3-round cap. Also r6 asked to drop the
60 s IME stale timeout; kept on purpose (owner asked for a timeout; the guard needs focus as well).
## Journal scroll view (ADR 0054), 2026-12-08
- PANote reload: `if(last) cur=NB.pages.length-1` runs even when a newer open (the list) won the race; a slow backward day open can then put the newer note on its last page. Pre-existing (book flips too); gate it on the reload still being the latest (pullSeq).
- Scroll view (GPT r3, parked at the round cap): (1) a list open that wins while a scroll-driven day crossing awaits its save can keep the old place (layout sees crossing=true); (2) a photo still decoding in a kept page picture stays a placeholder until the picture repaints; (3) the pad-wide photo cache that page pictures fill has no eviction, so photo-heavy scrolling keeps every visited photo's data.
- Scroll view (GPT r1, edge cases parked): (1) a pen on a picture two notes away opens one day, then the view's middle decides the next step, so it can stop on the note between; carry the pressed note through the open. (2) The trailing blank page's key uses blankAt, which newEntry() changes, so a view resting in it snaps to the page top when it becomes a note; give the blank page a stable key.
- Scroll view: a pen on another day's picture opens that day; that first press does not write (the open is async). Hand the press on after the open if the owner notices.
- Add page pressed while a note is still "Opening…" (its read-ahead copy on screen) is dropped when the real read replaces the copy (seen in the scroll-view e2e; the same in flip view). Refuse page add/delete while previewing.

## Nightly review 2026-12-09 follow-ups
- `pa:'prefs'` listeners that still take a message from any window (not fixed here; several tests post from the frame itself, so each needs its test moved to the shell side first): web/chat-ui.inline.html, web/ink-pen.inline.html, web/ink-anchor.inline.html, web/photo-ui.inline.html (uploadMaxBytes, client hint only), web/settings-rows.inline.html, web/note-ui.inline.html `applyPrefs` (openAi). Guarded already: note-ui onPrefs, note-float, note-yearbook, note-scroll.
- A paste dropped because the note was replaced says "页面已切换 · Page changed"; the wording does not name the note switch.

## Post-release GPT review of v5.57.0, 2026-12-09 (not fixed in fix/post-release-gpt)
- Year page count: an index row with no `pc` counts as one page (web/note-book.inline.html yearBook), and `pc` is written only on save, so an older multi-page note shows a wrong "n / total" and the scrubber cannot reach its later pages until that note is saved again. Read in the code; needs a backfill of `pc` when the index loads.
- Two-page spread: the facing page (web/note-spread.inline.html layout/paintInto) repaints only when the pair or page count changes; a photo that loads after the first paint may stay a placeholder. Not verified; check the image-ready path.
- Landscape spread swipe turns on pointermove (web/note-ui.inline.html near the spread drag), before the release checks for cancel, distance and Pencil takeover. Not verified on an iPad.
- iPhone print: the Share path (web/print-share.js) runs before the shell assigns the print job id (web/index.html), so an older PDF job may replace a newer job's Ready prompt; `navigator.share` may use an activation from an unrelated tap. Not verified.
- Settings (r2): reopening Settings while a Save PUT is pending shows the old Open-last-app value, then the Save stores the new one; the box and the setting disagree until reopened. Rare; web/settings.js.
- Bible 📖 (r2): a reference with one reversed part and one good part ("John 3:18-16,20") inserts only the good part without saying so (parseRefs drops the reversed part).
- Last app (r3): an App Edit reload (PASW.frameLoad without remember()) within the first 15 s after a launch restore can still be sent Home by the watchdog. Pre-existing; not changed by the r2 fix.
- Bible 📖 (r3): from Draw mode the insert waits on a save while switching to Text; a sheet cancelled during that wait still inserts (web/note-ui.inline.html insertHtml). Pass alive() into insertHtml.
- Journal book e2e (2026-12-09): test/note-spread-e2e.test.mjs (tests 3-5) and the WebKit case in test/note-book-e2e.test.mjs ("the scrubber opened note a at its page 2") fail about 1 run in 3 locally when two suites run at once, with or without the v5.57.2 ribbon fix; each passes alone and passed in CI. Find the timing dependency (curl animation vs. open) instead of raising waits.

- 2026-12-09: test/note-book-e2e "the year count ... ⋯ bookmarks" is flaky in WebKit, also on base a678557b (2 of 4 local runs): "timed out waiting for the index row lists it" (the journal.json bms write), once "the scrubber opened note a at its page 2" read 5/5. Needs a wait on the index write and on refresh() after B.open.

## Nightly handoff 2026-12-10: reviewer notes left open (none blocking)
- Journal year book (FIXED 2026-12-12): an old multi-page note (index row with no `pc`) now counts its real pages in the scrubber once the idle whole-journal fill (or the read-ahead) holds its copy, without being opened. The count is kept in memory only (`BOOK_PC` in workspace/apps/notes/index.html), never written to the index, since the copy may be this device's stale mirror; opening the note still fills and saves the row. No read of its own, no index write and no refresh at boot (the withdrawn `fillBookRows` did all three). Known limit: the fill runs only while the Continuous book or the scroll view is on, so with both off an unopened note still counts one page. test/note-book-e2e "idle fill" case.
- Page-turn style: when the pref write is refused, the turn follows the stored value again while the checkbox still shows the pick until `syncTurn` runs. The error is shown.
- Page-turn style changed in ANOTHER window reaches the open Journal only after `PAAppPrefs.read()` runs there; the e2e test changes the pref in the same frame. Seam: re-read on the storage event or on focus.
- Bible passage link: a typed list with more than `MAX_PARTS` (88) separate parts is refused at insert.
- First-use tips (web/tips.inline.html onScreen) check the viewport, not occlusion: on a phone the note-book-ribbon tip can show over the open note list (its anchor is under the list) and the first tap on a row only closes the tip (seen on the macOS CI runner, run 48723018993). Seam: drop the tip when elementFromPoint at the anchor's centre is outside the anchor.

- Nightly 2026-12-11 follow-ups (reviewer nits, parked): (1) Bible notes-list row onClick (all three copies) still decides by bookIdx/chapter only, so a tap on a row of the chapter that is still loading opens the note but skips the scroll to its verse; use VERSES_AT as openPassageLink does. (2) Redo of a pasted new page brings back the paste, not strokes drawn on that page after it (its own redo stack is dropped). (3) redo() -> restorePastedPage and undo() -> dropPastedPage are not awaited; a throw inside loses the entry with no message.

## Local-first save (ADR 0056), open edge cases from the GPT review of 2026-12-11
- A sender that removes a whole nested notebook (a Bible scope) while another tab adds pages under it drops those pages: give subtree deletion an explicit marker and merge over the union of base, current and sent paths.
- A commit whose reply was lost is replayed; if another tab edited the same page in between, the replay wins. Deduplicate by row revision on the node.
- test/offline-sync.test.mjs "broker flow ..." fails under a loaded parallel run only (settle-timed); passes alone.
- note-revisit-e2e long-task check (150 ms on CI) fails the same on v5.61.1 locally and on CI by a few ms (154): timing noise of the runner, not local-first save; revisit the CI backstop on its own.

## Phone typing view (v5.63, GPT review round 1, minor, parked)
- Keyboard Tab from a formatting control to a control behind the editor fires no focusout on the text layer, so the editor stays open (web/note-phonetype.inline.html, blur close). Phones rarely have Tab.
- PATips keeps the first registration of `note-phone-type`; after a pad is destroyed and remounted the tip anchors to the old Done button.
- A tap on a blank line below the text puts the caret at the end of the nearest paragraph (caretRangeFromPoint snaps), not on a new line.

## Scroll view: GPT review 2026-12-12 (v5.61.0..v5.63.x), parked at the round cap
- The scroll column's pointer count is per event, not per accepted pointer id; a lift of a press that began outside the stage can release a layout hold early.
- A picture whose paint fails is retried every 500 ms with no per-canvas deadline; a nearest failing page can use the frame budget each time.
- Batched pen segments composite overlapping caps once (one path), not per segment: antialiased edges at segment joins are a shade lighter than before.
- A paper change does not change picture signatures: other pages of the open note keep the old paper until repainted.
- Pencil log `read` entries: a read-ahead with an unreadable reply logs net/local, a rejected one logs nothing; opens cannot tell local from net (DATA.read drops the flag).

## Fresh read-ahead: two display-only edges left after GPT round 3 (2026-12-12)
- A read-ahead copy can show this device's synced row B when another device has restored the node to the mirror's
  text A: no notice fires (node == mirror). Display only: the open's node read replaces it. Fix idea: compare the
  served text, not the mirror's, when revalidating.
- The mirror's revision is its ts: two warms in one millisecond share it. The late answer then replaces a same-text
  row with the node's own text (no data lost). Fix idea: a per-write counter as the revision.

## Stroke merge known limits (docs/adr/0057, 2026-12-12)
- A shell older than v5.64 still open during the upgrade erases without a tombstone; the merge can bring such a
  stroke back once. Ends when every tab has reloaded the new build.
- A v5.63.7 held stroke pixel-identical to one already on its page counts as that stroke (policy since v5.63.7).
- Pending adds for a note not on the node yet ('no_note') are retried on every sync tick until it is there.
- Two devices typing in ONE paragraph at once keep both versions of that paragraph (no character-level merge).
- Concurrent text edits merge by paragraph (GPT r1): a paragraph one device deleted comes back if the other typed
  elsewhere at the same time, and a deliberate second copy of an identical paragraph collapses into one.
- A page deleted on one device while another edited it comes back with those edits (no-loss bias, GPT r1).
- GPT r4: a browser with no IndexedDB at all (private mode) still saves notebooks whole (save-data, last writer
  wins), as before v5.62; the one-file note tests (test/app-load) pin that path. Fix idea: pushMerged there too.
- GPT r3/r4: a device whose IndexedDB refuses the note AND cannot reach the node queues a whole-file write
  (offline queue, merge rule A on sync, not by stroke). Fix idea: the queue's sync goes through save-pages.
- GPT r4: page fields other than items and text (a bookmark `bm`) merge as "either copy's": a bookmark removed on
  one device while another draws on that page comes back.
- GPT r6 (no content lost; parked): notebook-level fields (template, paper colour) merge last-writer-wins; a page
  only the node has is placed at the end of the sender's order; a concurrent paragraph reorder loses its order;
  offline edits to a note another device deleted are dropped with it (ADR 0056 policy: a delete is deliberate).
- GPT r3 minor: an add whose reply was lost, retried after the user deleted its page, makes the page again with
  that stroke (no-loss bias). Fix idea: page tombstones in the skeleton.
- Nightly review 2026-12-12 (parked, not seen in real data): an app object with a STRING `$pg` inside a `pages`
  array that is not split (duplicate ids) of a document that also has a split `pages` array is read as a page ref
  (web/page-store.js psIsRef). A stroke record whose own `k` has the packing shape `<n>:<2|3>:` and no `p` is read
  as packed. Fix idea: a reserved-key escape at split time.
- GPT review 2026-12-12 r2 (rare, parked): a node read retires this device's synced row of a note even when the
  mirror write for that read failed (quota; web/offline-client.js warm() says nothing), so an offline reopen can
  show the mirror's older copy. Fix idea: warm() answers whether it wrote, and readRows retires rows only then.
- Reviewer 2026-12-12 (parked): the newest synced row of each note now stays on the device until a node read of
  that note (one extra copy of the note's text per note); the row store has no size cap. Fix idea: the sync
  updates the mirror itself, and the clean row goes at once.

## Scroll view router (2026-12-12, GPT review r1 leftovers)
- A T-tool palm that lifts as a tap (a click) on another page can move the caret there: route() does not check pen proximity for clicks (web/note-scroll.inline.html route).
- Page commands other than Delete (page paper, transcript, reveal) still act on the live page, not the page in view; call scroll.liveView() first as Delete does.

## Scroll view (2026-12-13, v5.66.8)
- The FIRST Pencil press on another day's page opens that day and draws nothing; the next press writes (route, ADR 0054).
  Starting the same press on the opened day needs the stroke handed over mid-press; test: note-scroll-pen-still-e2e.
- Chromium draws a picture's stationery rules up to 2 device px from the live page's, low on a page (DPR 2); WebKit
  (iPad) matches. note-scroll-settle-still-e2e checks pixels in WebKit only until Chromium matches.
- Journal Scroll view, known limits left by the 2026-12-13 settle-jump fix (web/note-scroll.inline.html, workspace/apps/notes/index.html):
  (1) the view still opens one day per step once it rests, so a long flick across many days is followed by a chain of day opens
  (the 2026-12-13 iPhone log shows 7 to 9 opens in about 3 s, single opens up to 1759 ms) and the pen is refused while one runs;
  open the day the view rests on directly. (2) A day that was never read on this device and has a page longer than one sheet
  still grows when its copy arrives (the index knows the page count `pc`, not the heights); the growth is anchored, so the page
  in view stays, but the scrollbar length changes. (3) An index row with no `pc` stands as one sheet until the idle fill reads it.
  (4) The idle fill stops when the note cache is full; days beyond what the cache holds are read when the view comes near them.
  (5) test/try-scroll-hud.js could not post its lines to the log listener from iPad Safari (lines stay on screen only).
- (6) Reviewer 2026-12-13: the open day's pages are remembered as heights in px at the current width (`remember(...{h})`
  in web/note-scroll.inline.html); after a rotation a day with no copy stands at the old heights until its copy is
  back. Store the page extent instead.
- (7) Reviewer 2026-12-13: the idle fill always asks for the first note not held, so one large note at the head keeps
  smaller notes that would fit from being read.
- (8) GPT review 2026-12-13 (v5.68.2): web/offline-client.js opens the offline DB at a fixed version; when a later release
  raises OFF_DB_VERSION, a tab still on the old page gets VersionError at each reopen until it reloads. Version is 1
  today, so nothing fails yet: when it is raised, the old tab must ask for a reload, and the test's fake IndexedDB must
  enforce version checks.
- (9) GPT review 2026-12-13 (v5.68.2): `fillNeed` in workspace/apps/notes/index.html keeps the size of the note that did
  not fit even after that note is deleted or shrinks, so the idle fill stays stopped until that much room is free
  (same seam as (7): skip the note that does not fit, by id and revision).
- (10) GPT review 2026-12-13 (v5.68.2), not fixed on purpose: a tab still on v5.68.0 merges nested lists by the old block
  rule and gives the same merge id as v5.68.1+ for another text. Putting the text in the id was tried and withdrawn: it
  made a delete on any older copy come back (round 2). Rule for later: a change to the block rule ships with a reload of
  old tabs, never with a new id scheme.

- (11) GPT review 2026-12-13 (round 3, capped): a day of more than PC_MAX (500) pages whose copy is not in memory stands as
  500 sheets in the Scroll view until its copy is read (the growth is anchored). Draw only the sheets near the view
  instead of capping the count.
- (12) GPT review 2026-12-13 (v5.68.2): when the page kept at the top of the Scroll view gets shorter than the kept offset,
  restore() carries the rest of the offset into the pages after it. The clamp withdrawn in v5.68.3 (commit 32b09057) was
  not what threw the CI fling back (a main-thread stall was, fixed with its own test); it can be tried again.

- (13) The ⋯ row 上一页 on page 1 stays enabled and only answers with a message; disable the pad twin so the row greys
  out. (The delete half was fixed on 2026-12-13: the trash opens the day in view first, and a note's only page deletes
  the note or clears today's page; test/note-delpage-onlypage-e2e.test.mjs.)

- (14) Verse ink, parked from the 2026-12-13 Pencil-lag fix (a pen lift now repaints only the changed box):
  (a) placements() still re-measures EVERY ink group at each pen lift (lineEl() scans all verses per group), so the lift
  handler grows with the ink in the chapter: 20 ms at 100 groups, 39 ms at 300 (Playwright WebKit on a Mac; an iPad is
  slower). Cache the line elements per reflow and re-measure only groups on lines that moved.
  (b) web/local-save.js schedule() -> syncable() -> rowsOf() reads the whole row store (every note's text) at each save,
  each verse stroke included: 16 to 46 ms per read with a 47 MB store on a Mac. Read the keys of one app instead.
  (c) The verse layer has no Pencil recorder (PAPencilLog attaches only to a note pad), so the owner's iPad left no
  timing for this report. Attach the recorder to the verse ink too.
  (d) The verse scroll report of the same day ("only scroll one verse line at a time", later "works again") was not
  reproduced (20 s scroll in the iPad Simulator: 1 to 2 frame gaps of 50 ms on John 4 and on Romans 7). Unexplained.

- (15) GPT review 2026-12-13 (delete a note's only page), parked, both older than this change (the drawer's delete has
  them too): (a) another tab or device still holding the old index can write the deleted row back (a save in flight
  re-adds it through SAVE_RELOOKUP, or its next index write lists it); the file stays a tombstone, so the row opens
  blank. Needs an index tombstone (deleted ids) the merge and the save respect. (b) A read of the note that started
  before its delete and lands after VISITS.drop puts the old copy back in the visited cache (display only; never
  written back). loadNote should drop a copy whose id is no longer in the index.
  Rejected: an edit on another device while this one deleted offline brings the note back; edit beats delete is the
  merge's rule (web/offline-merge.js) for every delete.
  (c) GPT r2: the node-copy check before a whole-note delete reads this device's copy when it has unsynced edits, and
  a page added elsewhere between that read and the tombstone is not seen. No bytes are lost (the tombstone is a synced
  write: web/offline-sync.js merges it with the node's file and an edit beats a delete), but the note then has no
  index row. A revision-checked tombstone on the node (lib/appdata.mjs) would close both.

## Offline worker hand-off: GPT review round 5 of v5.68.10..v5.68.12 (2026-12-13), parked
None loses data or leaves a client stuck past its next shell boot; each needs a release-time window or a stall.
- (a) Round-4 point, narrowed but not closed: when /sw.js still loads or installs after the 4th retry (SW_RETRIES x
  SW_RETRY_MS in web/sw-client.js, ~2 min), the new worker reaches `waiting` with no page left to send pa-skip; the
  open page stays on the old worker until its next boot. The old worker gets no hand-off, so it deletes nothing.
  Fix idea: after the timed retries, keep one reg `updatefound` + statechange listener that runs the hand-off when a
  worker reaches `installed`. Also swLetNewWorkerIn returns false when reg.update() rejects (offline) without
  checking an already-waiting worker; let a waiting worker in even when the update check fails.
- (b) adoptBuild (web/sw.js) deletes the old pa-<build> cache, with its /app/ pages, before the boot prefetch stores
  them again; offline in that window, an app page (the Journal) does not open offline until the next online boot
  (its IndexedDB notes are intact). Older than v5.68.10; the deferred retry adds a second window (prefetch saved the
  pages into the old cache, then the retried hand-off deletes it). Fix idea: carry /app/ entries into the new cache
  like moveChapters does for chapters.
- (c) A BIBLE_DATA_VERSION bump drops the old corpus at activate (dropOldBible) before the new one is fetched, so a
  device offline right after that update has fewer chapters; a prefetch that saw `done` before a retried activation
  does not run again that boot. No bump is planned; keep the old cache until the new one is marked done.
- Rejected: "reload loop on a stale shell" needs /api/build to answer while every navigation fails at the network;
  PAUpdate checks on visibility or every 15 min, never in a tight loop.

## Journal list row tag chips on touch (v5.69.11, cb7a22b)
- On a narrow touch row (390 phone, 820 iPad drawer) only about 1 tag chip shows, since the tag group is one
  18 px line with overflow hidden. '+n' still counts only the tags past the 3-chip cap, not the clipped ones;
  fix idea: count the chips that wrapped out of sight into '+n'. The search strip still lists every tag.
- The centre tap clears the chip line by about 13 px when the row has a preview line. A row with tags but no
  preview line would have a smaller margin; not seen in practice (tags come from the note text). Fix idea: pin
  the e2e with a tags-only note.
- Nightly fix in parallel, one publish per repo (docs/adr/0063, 2026-12-17, replaces the one-at-a-time order of ADR 0062): known limits, read in the code and tried with the throwaway lane, not on the owner's node: (a) a combined change refused at the publish (red CI, a merge refusal) costs every fix in it that night; a bisect (publish the halves) would save some but adds publishes. (b) Phase A's sessions share the agent queue (max_concurrent) with the owner's chat at the run's time, and render pages in headless Chromium up to fix_parallel at once; not measured on the node. (c) Each phase-A checkout (<selfpub_root>/nightly/slot-N, combine) keeps its discarded change records in its own state.json, never pruned. (d) Phase A and the publish share the one deadline_min; a long phase A leaves less time to publish. (e) With several fix:"selfpub" repos, the night still stops at the first repo whose publish released, merged or is in CI. (f) Two fixes of the same file are never put together (the second is left out as a conflict, round 2: git apply can move a hunk to a repeated context); a finer merge would save some but must never apply at an offset.

## Nightly fix, open edge cases (docs/adr/0062, 0063; all read in the code, none tried on a node)
- Since ADR 0063 a phase-A try or combine step still running at deadline_min is cut off for the run (fix-each.mjs byDeadline) but its agent turn goes on in the background in its own checkout until task_timeout_minutes (30), holding an agent queue place. The final publish's own turn is not raced (only its CI wait is bounded). Fix: pass the time left as the turn timeout to coreTurn (wire.mjs).
- Briefing reason: `why = why || 'the run deadline was reached'` (fix.mjs) keeps an earlier try's reason, so a finding that failed checks and then ran out of time reads 'checks', not 时间用完了.
- A stale fix_budget_min in a node's config is silently ignored (config.mjs does no unknown-key check); harmless, no warning.
- If fixAll or fixRecord throws outside the per-finding try (e.g. tryEach's own bookkeeping), runNightlyReview rejects with no briefing; the repos are reviewed again next night, no data lost.
- Lost merge reply: selfpub finishSelf records 'ready' when mergePR throws in the merge step; if GitHub did merge, nightStop is not set and a later repo's publish ships that code unannounced (ADR 0063: one publish per repo, so only across repos). Fix in fix.mjs (lib/selfpub may not change): ask GitHub for the PR's merged state after a merge-step error, or stop the night on it.
- The deadline tests (night-stop.test.mjs, fix-parallel.test.mjs) prove nothing new starts after the deadline and the run returns at it; they do not bound the cut-off turn itself (see the first item).

## PC page buttons in the floating panel (fix/pc-page-buttons, review 2026-12-17)
- Scope (read in the code): the diff changes only web/note-float.inline.html plus tests. The panel shows the pad's OWN .pan-prev / .pan-lbl / .pan-next. Their handlers are unchanged at note-ui lines 5349-5350 (flipTo(stepOf(+-1))), and so is the disabled logic at line 4441. Where a page turn goes is unchanged, there are no new handlers and no keyboard shortcuts. The ⋯ rows still press the same buttons. No duplicated handler code; the unit test pins that.
- Tried on the mini, Chromium and WebKit, with a throwaway node, a generated 6-page entry and my own probe file (since deleted): rapid double clicks, 5 rapid clicks and 8 rapid prev clicks in portrait 820, plus a double click in the 1280 spread, always end settled. The label matches the page shown, nothing is stuck, and the saved pages are intact. On the last page › is disabled, and clicking it does nothing (no new page).
- Tried on the mini: clicks that land during a turn animation are dropped (5 fast clicks moved one page, 2/6 to 3/6; a double click moves one page or spread). This matches the pad's old ‹ › buttons and is never a wrong state. A PC user who clicks fast may expect one page per click. That is a possible follow-up, not in scope.
- Tried on the mini, both engines: a mouse drag with the pen that is released over › does not turn the page.
- Text box open, then ›: in Chromium (tried on the mini) the typed text was kept and showed again after ‹. In WebKit this is not verified, because my probe's typing never reached the text layer (focus stayed on BODY), a harness problem. Read in the code: the panel ‹ › do not preventDefault on pointerdown, unlike B/I/U, scroll, grip and ⋯, so in Chromium the click takes focus from the text layer. flipTo commits the page HTML anyway, so I saw no data loss.
- Touch devices unchanged (tried on the mini, both engines): at 820x1180 and 1180x820 with hasTouch, the panel shows no ‹ › and ⋯ keeps the prev and next rows. The 390 phone keeps them too, per note-float-e2e, which passes in both engines.
- Hybrid touch laptop (read in the code, not verified on a device): the CSS shows the buttons when hover:hover, pointer:fine and min-width:601px all hold. The JS shows the rows when narrow (max-width:600px) or when the PC query is false. The two rules are exact complements, so every device has exactly one way to turn pages, whichever pointer the OS reports as primary. An open ⋯ refills on a matchMedia change. A frame width of 600.5px showed buttons and no rows in both engines (innerWidth rounds to 601; tried on the mini), so the width gap leaves no hole. A more robust single source would be pagesRows = !shown('.pan-next').
- Hosts: the Journal is covered by the new suite (5/5 in Chromium on the mini). bible-note-float-e2e and note-float-e2e pass 5/5 in both Chromium and WebKit on the mini. The unit tests note-float and note-float-detach pass. The Bible note check runs in a mouse context but its test is named 'iPad 1210x834'. The new assertion therefore tests the PC case, and the Bible note on touch is not covered.
- Layout at 820, 1280 and 1920 (screenshots looked at, Chromium and WebKit): ‹ n/m › sit between the Scroll / Flip switch and the trash in one row, inside the panel and the viewport, with no overlap. The count label is 11px (an existing .pan-pages style), small for a phone-first rule, but it is a label, not body text.
- Tip (read in the code): PATips shows at most one tip per page open, in registration order. note-page-btns is registered after the scroll-toggle and Today tips. A PC user who still has not seen the Today tip, which only anchors while ⋯ is open, sees the page tip at open, and the Today tip waits for a later open. That is how PATips is designed, but it does delay that one tip by one open. The page tip waits while any .pan-pop is open (tested in the suite).
- R4 (read in the code): web/note-float.inline.html was already 378 lines on origin/main and is 389 now, with a TODO naming the seam (the page bar's hosting). R4 allows net growth of an over-budget file for a bug fix, guard or test hook; this is a small feature extension of the file's existing page-bar hosting, not a new subsystem. Worth an owner call, but I do not treat it as blocking. note-ui.inline.html is untouched. The new test file is 143 lines.
- Tests weakened? No. note-float-e2e now pins prev and next in the desktop bar and 0 ⋯ rows on desktop, and 1 row on the phone. note-scroll-toggle's DESK context gained hasTouch, so the iPad case stays tested. pageCmd clicks the panel buttons when they show. The new unit test pins source text with regexes, which is brittle to reformatting but not weaker.
- Commit (read): author csheargm noreply, with no Claude trailer or footer. I saw no private data in the diff.
- Mini cleanup: my clone, bundle and screenshots were moved to ~/.Trash and no process of mine is left. The one WebKit/node run still active on the mini (note-spread-facing-edit, 20 s old) belongs to another agent and was left alone.

## Nightly fix in parallel, review round 3 (feat/nightly-fix-parallel, 2026-12-17)
- Scope: round 3 review of origin/main (83cca6c, v5.77.0)...feat/nightly-fix-parallel (1ec2aee), in a throwaway clone (since moved to the Trash). origin/main had nothing the branch lacked; main already has nightStop's 'in-ci' -> 'busy' (diff context, read in the code). The release clone was not edited by the review.
- Guards unchanged (read in the code, by git diff): no change to lib/nightly-review/check-guard.mjs, lib/nightly-review/named-test-edit.mjs, lib/selfpub/**, or .github. The combined change in phase B runs the same runSelfpubFix: the jail backstop runs on applyAgent's toolCalls, which list every changed path, so dot-paths are still refused. It also runs the server checks, the claims check, checkProblems with the union of the named tests (each diff already passed alone with its own narrower set), and then publishNightly with the full publishGate and CI. retries is forced to 0 in wire.mjs startFix, and the CI follow-up is removed, so no model turn touches the combined change.
- Exit traces (read in the code): (1) success: one startFix per repo, every kept finding 'released' with one shared version, the Fix line 'N went out as one change', nightStop='deploy'; (2) combined change refused by a guard, the checks, the gate or red CI: nothing merged, the change discarded, each kept finding 'combined' with its inner reason, the line 'nothing was published', the night not stopped; (3) conflict: only the later diff left out ('conflict'); (4) PATCH_STALE: nothing published, every finding 'stale'; (5) deadline: phase A try cut off by byDeadline reads 'deadline'; in combine every remaining finding reads 'deadline'; before the publish every finding reads 'deadline' and startFix is not called; inside the publish fix.mjs checks the deadline before checkProblems and publish, the CI wait is capped at the deadline, then 'in-ci' and nightStop='busy'; (6) a throw in tryFix or combine is caught by byDeadline as 'not-started', in startFix as 'not-started'; (7) merged with no release reads 'merged', nightStop='afterMerge'. No path calls startFix twice for one repo, no second repo starts while the first is in CI, no publish starts after the deadline check.
- Tests (tried locally): the 9 nightly-review test files passed (fix-parallel, fix-each, night-stop, autofix, autofix-guards, e2e, nightly-review, check-guard, named-test-edit). The real-wiring tests (pool, conflict, CI red) use the real lane, guards, gate and a fake GitHub that enforces CI; the stand-in fixAll tests check ordering and counts only; the real applyAgent refusal of an empty or unknown base is tested separately. Commits: author csheargm, no Claude trailer, no private paths or hosts in the added lines.
- GPT review (Codex, one run, about 10.8 KB, each point checked in the code), adopted as notes: (a) phase-A gateSaysNo misses publishGate's builtOnOldShell check (lib/selfpub/routes.mjs:110): a fix that registers a shell part in lib/shellhtml.mjs passes phase A alone, then OLD_SHELL refuses the whole combined change and every finding in it is lost (fails closed; cheap fix: add builtOnOldShell(repoDir(sroot)) to gateSaysNo in fix.mjs). (b) slot and combine screenshots go to the main lane's shots/ folder (chat.mjs:74 builds the renderer from the global cfg before ...over replaces it); random ids, so disk only. (c) a manual Run now soon after a cut-off can find a stray turn still holding slot-N or combine's lock (IN_FLIGHT): phase A fails it as 'other', combine reports 'clash' ('did not pass together'), a wrong reason but fail closed.
- GPT points rare or pre-existing, kept as notes: (d) lost merge reply (listed above): the new 'combined' words say 'nothing was published for this repo tonight' while the code may be on main, a stronger false claim than main's words; (e) PATCH_STALE is also raised for an apply or compare failure when main did not move, so 'main changed' can be a wrong reason (fails closed); (f) PR creation (openChangePR: up to 40 blobs, 60 s timeout each) starts before the deadline but can end after it, same publish path as main; (g) synchronous git clone and fetch (120 s timeout each) in parallel slots can delay the byDeadline timer by a few minutes, less than one model turn; (h) fix_max counts findings the deadline cut off before they started, so a later one can read 'max'; (i) CI green but the merge stalls past publish_wait_min reads 'waiting for CI' (pre-existing in awaitPublish); (j) test helper applyPr ignores deletions and file modes (no current test uses them), and the cut-off test does not check the stray's cleanup or slot reuse.
- GPT points rejected as blocking: two selfpub repo entries publishing twice (config allows several fix:'selfpub' entries, main behaves the same, item (e) of the ADR 0063 limits); publisher poll-timeout letting a later repo publish (the first PR is left unmerged and the node never merges it, so main never gets two overlapping changes); verify and plain-words turns starting after the deadline (outside this diff, pre-existing).
- Design limit for the owner (from ADR 0063, read in the code): code fixes are CI-only, so 'checked alone' in phase A means the static guards and the gate preview only; one bad code fix turns the single combined CI red and costs every fix of that repo that night. Owner point (3), 'a fix that fails is dropped alone', holds for guards and checks, not for CI (ADR 0063 and limit (a) above).
- Not verified: nothing was run on a node. Parallel headless Chromium renders and agent-queue contention with the owner's chat were not measured. Local trusted test runs in parallel slots (data-only changes) could collide on fixed ports; that would fail closed.

## Nightly handoff 2026-12-18: left open after the GPT review of the ten fixes
- Save guard, shrink allowance (web/note-ui.inline.html makeSaveGuard, about line 1510; pre-existing, GPT reproduced it
  with the real guard): a write that succeeds resets `shrinkOk=false` whatever edit it was for. An autosave in flight at a
  cross-page drop (web/note-xmove.inline.html drop calls allowShrink, then scheduleSave) ends after the drop and takes the
  allowance, so the queued save of the drop is refused ("strokes 1→0") and the node keeps the lifted items on the source
  page until another allowed shrink. Fix at its root: tie the allowance to an edit generation, so an older write's answer
  cannot use up a newer allowance. Rare race; not fixed in the handoff (R8: the guard is its own change).
- The spread's sheet: a stroke drawn on it and undone before any save leaves a tombstone, so the blank sheet is now stored
  as a page (safe; works against "no pile of empty pages"). Read in the code.
- test/note-launch-readonly-e2e.test.mjs: the Paste button is now always pressed, but a button whose handler is
  disconnected would still pass (nothing pastes). A control that the same press pastes once the note is the node's is
  missing. test/nightly-review-fix-parallel.test.mjs: the Windows path compare is read in the code, never run on Windows.
- Release v5.79.2, pre-push on the Mac (load 15 to 20, another session's tests running): chat-verify-keep-e2e "bible
  390x844" timed out twice waiting for `.pac-vfy:visible` (60 s), once in the pre-push run and once alone, then passed 3
  times on the same tree and once on main. The release does not touch that path (send() only). Not root-caused.
- Ship clones: tools/pre-push.sh fails "the versions manifest lists every tracked built-in page" when the private overlay
  (superelf-mine) is laid BEFORE the push, because the overlay's apps are then on disk. Lay the overlay after the push,
  or teach the test to skip untracked app folders.

## Copy page, known limits · 冲突副本页的已知限制 (2026-12-18, feat/copy-page, ADR 0065)
- An open pad is not refreshed after the node made a copy page: the device sees it on its next open of the note.
- Which text stays on the page is chosen by hash, not by time.
- A save whose answer was lost, retried after another device deleted a page that save had edited, brings that page
  back (psMerge: an edit beats a delete it never saw; the same with offline.text_copy off). For a copy page this means
  a deleted copy that a device had edited can return on a retry. Closing it needs the node to know a save was already
  applied (a per-device save id), not a merge rule.
- A merged page is stored in the merge's key order, not PANote's; a device's next save rewrites it (content equal).
- `offline.edit_on_copy` stays off: its two typed-text loss paths (text only in pad memory when the copy's read fails;
  the shrink floor armed before the replay) are not closed by the copy page.

## GPT review of v5.81.0 continuous pages (4fb10115..6dd4aee4), minor points · 连续页 GPT 审查的小问题 (2026-12-18)
- GPT review ran (ChatGPT via Codex CLI) on 4fb10115..6dd4aee4 within the 15 min limit, first try. The output was not
  empty: 4 findings. Nothing was fixed or committed by the review job itself.
- GPT #1 (wrong day when notebook ids are missing): CONFIRMED, blocking; fixed in the date-labels release (c90fd7fe).
  Tried locally (harness).
- GPT #2 (a missed lift contaminates the next stroke): CONFIRMED, blocking; fixed in the date-labels release
  (c90fd7fe). Tried locally (harness, mouse id case); the Pencil new-id case was read in the code.
- GPT #3 (dayInk sets held=true right after postMessage, before the store answers): REJECTED as a new serious bug.
  Same pattern as the existing held-ink path (ADR 0057, heldAdd in workspace/apps/notes/index.html): a failed store
  shows a NOT_SAVED notice and retries every 5 s. Loss needs a store failure plus closing the tab despite the notice.
  Minor gap, open: TXT.later says 'kept on this device' even when the store failed. Read in the code.
- GPT #4 (Continuous book turned off while a day is open keeps that day's offset until the next open): REJECTED as
  serious. Layout only (page 1 shown alone on the right, counter '1 / 2'); no ink is misplaced because press, slotAt and
  layout all use the same off(); it clears at the next open of a day. Read in the code (web/note-spread-side.inline.html).
- Own check, accepted-pointer rule in onMove/onUp: no regression found. onPenGone (document capture) runs before the
  window bubble-phase delete of accepted, so a pen lift seen off the ink still ends the stroke. finger-draw and
  finger-erase return before the accepted check. lateStart re-enters onDown, which calls acceptPtr. Read in the code.
- Own check, joinInk vs held pending adds: dedupe by stroke id through imApplyAdds, so ink is not added twice. Read in
  the code, not run.
- Own check, today's blank page: a pen stroke there is deliberately not kept (no entry, no page id) and TXT.lost tells
  the user, by the ADR 0066 one rule. A design choice, not a bug. Read in the code.
- Own check, carried pairing offset (open): off() is keyed on the notebook id. A legacy entry gets a fresh minted id at
  each read, so between the preview copy and the loaded note the offset can be counted again and the page can switch
  sides mid-open. Layout only, not serious. Read in the code.
- The repro harness was a scratch copy of test/note-spread-press.test.mjs with a settable picture (kind/day/pg/entry);
  it was not committed.


## Nightly fixes 2026-12-19 (fix/nightly-1219), left open · 夜间修复后留下的小问题
- App order, two tabs: an open a ▲/▼ move carries stays in the device store until the node answers the move (so a closed
  tab loses no open). This tab holds it back (web/app-order.js `held`, in memory), but ANOTHER tab of the device still
  sees it as a plain kept open and may send it while the move's PUT is out; the open then goes back on top of the move.
  Same when the tab is closed after the move reached the node but before its answer: the next boot sends the open again.
  Order of home cards only, no data. A full fix keeps the move itself in the store beside the opens. Read in the code.
- Copy page, one version with two texts (web/ink-merge.js imSameMark): a shell from before this fix does not read the
  version-and-text mark, so a retry merged on such a device is still a new conflict there. The node decides, so the
  node's page is right once it runs the new code. Read in the code.
- Continuous pages: PANoteSpreadSide.track asks the host's place() on every off() (a walk over the list of days) to see
  the book's switch. Not measured on a real iPad during a page drag; if it shows in a profile, let the host report the
  switch instead. Not verified.
- workspace.example/apps/bible is an older Bible page with no finger counting; the chapter-end finger fix does not
  apply to it. Read in the code.
- Bible finger count (shared-apps/bible/index.html, liveFingers): a finger whose lift event never arrives stays counted,
  so long-press stays off until reload; before the 2026-12-19 fix any other finger lift lowered the count by accident.
  Possible fix: set the count from liveFingers.size and clear it on visibilitychange. A lost touch lift on iPad is not
  verified. From the review of fix/nightly-1219.
- Copy page (web/ink-merge.js, about line 134): a device that types on top of the lost text under a shared version id
  reads as an edit of the page and replaces the kept text with no copy. Present before the 2026-12-19 fix. Read in the code.
- Flake: test/config-watch.test.mjs:88 "a save that straddles a poll" counted 2 reloads once in the full unit job
  (2026-12-19, Mac load about 10); passed 3 of 3 alone. Same family as the 'a burst' case at line 74. Needs a root fix
  (the test's timing against the poll interval), not a retry.
- Offline save guard (web/offline-client.js write, nightly 2026-12-23): when the mirror lookup gives no answer and the
  shell counts no unsent draft (status.pending is 0), the save still goes to the node unchecked. Left open on purpose
  (test/offline-sync.test.mjs "online save survives a missing or blocked mirror"). Two cases stay unguarded: a count that
  failed at boot, and a mirror another tab changed with no draft queued. Read in the code.
- Chat and study reader fixes of 2026-12-23 (scoped draft kept after send; PDF picker left in the chat panel) are pinned
  by tests that run the shipped lines against stand-in elements, not by a browser flow. Not verified on a device.
- Offline queue publish (web/offline-db.js enqueue, GPT review 2026-12-23 round 3): when the deadline fires while the
  transaction is committing, abort() throws and the save waits for the commit with no further limit. A store that stalls
  exactly during commit is not verified on any device. The other choice (answer "not kept") can report a failure for a
  save that then commits.
- Nightly fixes 2026-12-25, left open after review (rare cases, read in the code or run in node, not on a device):
  Duplicate page fills the page clipboard only when it is empty, so a second Duplicate then Paste pastes the first
  duplicate (web/note-writing.inline.html). Ask Elf: an answer stored after a concurrent eviction keeps one dead turn id;
  a turn near ORIGIN_CAP stops follow-ups being remembered and the user is not told (lib/elf-memory.mjs). Journal
  duplicate: the tombstone write result is not checked, so in a full outage the copy stays (web/journal-books.inline.html).
  Title editor: Cancel after a failed save keeps the new title in memory; server error text is English only. Page drag:
  no lostpointercapture handler, so a drag whose grip is detached stays set until the dialog reopens
  (web/journal-design.inline.html, at the 300-line budget: split before adding). `gzip;q=` (empty q) reads as q=0
  (lib/html-encoding.mjs).

## Nightly 2026-12-26 fixes, the rest · 12-26 夜间修复的余项 (reviewer, fix/nightly-1226)
- Two-page view: a sideways selection sweep still clears the selection when there is no spread to turn to
  (web/note-ui.inline.html fingerFlipMove, spread branch); the one-page path is fixed. Read in the code, not tried.
- Journal cover saves now run in one queue with no time limit (R19): a store read or write that never settles would
  hold every later cover save until the page reloads. Not verified whether the store has its own deadline.
- test/journal-covers-save-queue only reads the source text; a behaviour test (two overlapping saves on a slow fake
  store, both ids in the last write) would pin the invariant.

## Nightly 2026-12-27 fixes, the rest · 12-27 夜间修复的余项 (fix/nightly-1227)
- Reading ribbons, both devices online: the ribbon tap reads verse-bookmarks.json fresh and then writes the whole
  list, so a save from another device between that read and that write (well under a second) is still replaced.
  The per-verse merge covers a save queued while away from the node (web/offline-merge.js mergeMarks). Closing
  the online gap needs a conditional write on POST /api/save-data (the tag of lib/data-etag.mjs as If-Match).
  Read in the code, not tried.

## Nightly 2026-12-29 fixes, the rest · 12-29 夜间修复的余项 (fix/nightly-1229-stationery)
- My templates index, two devices saving at once: a background save now waits INDEX_SETTLE_MS (2 s, guessed) before
  its read-back, so it sees and repairs a replacement by a device whose request took less than that. A slower request,
  or a foreground save on the other device (no read-back), can still replace the list. Closing the gap needs the same
  conditional write on POST /api/save-data as the reading ribbons item above. Run in node on two stores, not on devices.
- Cancel during the layout check: a job cancelled BEFORE its answer reached the page (the server finished, the page
  had not yet read it) is not in the cancelled set. Read in the code, not tried.

## Nightly 2026-12-30 fixes, the rest · 12-30 夜间修复的余项 (reviewer, fix/nightly-1230)
- Studio storage check (lib/studio-page.mjs storagePaths): the comma branch also reads a middle default parameter
  (`function g(a, F='x.json', b)`) as a constant, and the last match wins, so such a parameter holding the old file
  name could hide a real rename of `const F`. Contrived; closing it needs the comma branch tied to a const statement.
- Studio preview now runs PALang like an installed app: a draft showing "中文 · English" text is switched to one
  language before the checks read it, so a check that expects the two-language string fails in preview. Read in the code.
- Home box to Studio (web/elf-memory-entry.js asksToBuildApp): strict wording check. Known misses go to chat, for
  example "build the habit app" and "做一个记录喝水的应用"; known wrong take: "开发一个应用要多少钱".
- Assistant OAuth, left from the 2026-12-31 nightly fixes (rare edge cases, GPT review): (1) when removing a grant file fails (disk fault) the retry list lives in memory only, so "account deactivated, removal fails, account reactivated, node restarted before a later sweep succeeds" restores the grant; a durable revocation record checked by oauthRestore would close it. (2) consent-link expiry and the used-link list read the wall clock; a backwards clock correction inside the 5-minute link life lets a denied link be shown again. (3) a signed-in member who denies 4096 fresh links inside 5 minutes fills the used-link list and blocks approvals for everyone until they expire; a per-account cap would close it. Seam: lib/assistant-oauth.mjs forget(), unseal() and finish().
- Left from the 2027-01-01 nightly fixes (reviewer notes, read in the code, not fixed): (1) when both removing and
  emptying a grant file fail (read-only disk), the retry list is still memory only and nothing is shown; an emptied
  grant file is never cleaned up after a restart. (2) Format: after "Suggestions unavailable" or "Add typed text"
  the hint no longer shows the AI notice although the next tap on Design for me sends again (both tabs).
  (3) web/note-format.inline.html `decode` repeats the entity chain in web/note-writing.inline.html (R3 seam: one
  shared helper); the file is at 295 lines, so the next feature there earns a split first. (4) A formatted page whose
  title line was later edited past 58 characters keeps its <strong> and is no longer reflowed (no text lost).
  (5) Sheets split by Format before v6.16.1 keep no Bible link; no migration. (6) The link-limit refusal tells an
  append-only connection that a passage holds 10 Journal links.
