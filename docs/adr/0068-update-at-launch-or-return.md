# ADR 0068: A new build is taken by itself only at launch or on a return, never while the page is in use

Date: 2026-12-19 · Status: accepted (the simplified rule; it replaces a "reload at a safe moment" design that was not
merged) · Amends docs/adr/0026 (the update check) and docs/adr/0060 (the boot check under "open last app on launch").

## Context

After a deploy an app page could keep running the OLD build, shown on a throwaway node in WebKit and Chromium:

1. A page left open asked the node for its build only when it became visible again or every 15 minutes.
2. On a relaunch where the node answered the shell slower than the shell limit (offline.shell_timeout_ms, 2 s), the
   worker served the device's copy of the shell, and the app page with it. With "open last app on launch" on, the boot
   check only showed the "Update ready" line (PABootFirst.holds), so the old build stayed until a tap.

The owner tested a handwriting fix on the iPad while the old ink code still ran.

A first design reloaded a page IN USE at a "safe moment" in four steps (ask the app for its place, let the app go, tell
the worker, reload). After two review rounds it still lost things: it reloaded while the node was unreachable and landed
on the offline page, a reload called off after the "let go" step left the app closed on Home, and the Bible note closed.
The owner's rule after two failed rounds: simplify, do not patch a third time.

## Decision

1. **A page that is in use is never reloaded by itself.** There is no leave step, no place capture, no list of busy
   signals, no record of failed saves and no cancel logic.
2. **A reload by itself happens only at two moments, and only when ALL of these hold** (web/update.js `autoReloadWhy`,
   one pure function):
   a. at launch (the boot check) or when the page becomes visible again after being hidden;
   b. a time-limited /api/build read has just answered with a build different from the running one;
   c. no press, touch or key has happened on the page since that launch or that return. The shell listens itself; an
      app page posts each press, touch and key to the shell (web/busy.inline.html, `pa-input` with `hard: true`; a
      scroll or a move is not one, so a chapter the app restores by scrolling does not count). A post without `hard`
      (an app page older than this rule) counts as input;
   d. nothing is unsaved or in flight, by the check the page already had: the open app's own answer to `pa-busy?`
      (busy, or no answer in 500 ms, counts as busy), a leaving app still saving, the composer's draft, a turn in
      flight, a queue drain;
   e. this tab has not already reloaded itself to this build (sessionStorage `pa_auto_reloaded`, written only right
      before the reload). Storage that cannot be written means no reload by itself.
   The place comes back the way every launch brings it back (the last app, the Bible chapter, the Journal page). The
   launch and the return are exactly when that restore already runs.
3. **Every other newer build shows the "Update ready" line**, as before: the reader touched the page, something is
   unsaved, the answer came from the poll or from Settings. A tap reloads, as before.
4. **The poll asks every 2 minutes** (offline.update_poll_ms, 120000, guessed, not measured; 0 = the old 15 minutes),
   read at each tick and re-armed when a config answer changes it. The poll only ever shows the line. **offline.auto_update** is the off switch: false = a newer
   build only ever shows the line.
5. **Settings shows the node's build** under the running one ("On the node: … · not running yet" or "· running"),
   read again each time Settings opens. When the node cannot be read it says "Cannot read the node's build"; it never
   shows a guess.
6. Offline or the node unreachable: the read fails within its limit and nothing reloads. A new shell that does not
   arrive in time (a stuck node) means no reload at all (F1 below); a node that still serves the OLD shell is reloaded
   onto once, and the mark of 2e then keeps it to the line. No loop.

7. **F1 (review B1): the new shell is in hand before the page leaves.** After the decision the worker reads the node's
   shell whole within offline.update_ready_ms (5 s, guessed) and keeps it for that reload (a launch's request still
   running is the one waited for). Not in hand in time, a failure, no worker: no reload, the line (`last()` 'slow').
   Then THE LAST CHECK: (a), (c) and (d) again. In the same task the page is covered ("更新中… · Updating…", above the app
   frame; it takes presses and touches, and it takes the focus, so keys reach neither the shell nor a box focused inside
   the frame) and reloaded; the worker answers from the shell it holds. Checked in a real browser, Chromium and WebKit
   (test/stale-build-e2e.test.mjs): h and i find no press, stroke or key reaching the old page after its last check, but
   in the runs so far the cover stood about 7 ms, so they put little or no input ON it; keys from a box focused inside
   the frame are proved by l alone (the Bible note's text layer focused, the cover raised by updCover itself, keys typed
   on it reach neither the frame nor the note; fails in WebKit without the cover's focus). Blurring the frame element
   alone, or inert on it, is NOT enough in WebKit: keys kept reaching the box focused inside it (K1); the cover's own
   focus is what holds them. If the new page has not replaced the old one within offline.update_commit_ms (3 s,
   guessed), the navigation is stopped (`window.stop()`), the cover goes and the line shows. An open dialog counts as
   busy: a modal sits in the top layer above any cover, and Settings holds typed text.
8. **F2 (review B2): typed text counts as busy.** PANote reports text waiting on its 200 ms commit (and its save,
   waiting or in flight, through its guard); PABusy itself counts text in the focused box on every app page; the
   Journal, Smart Notebook, Productivity Hub and Tasks watch their own waiting or in-flight saves. PANote already commits
   and sends typed text on `visibilitychange` hidden and on `pagehide`.
9. **G7, G1 (GPT review of v5.85.2).** Every composer counts its chips and its uploads in flight (the shell's
   `attachments`, `attachingFiles` and the 📷 shot; PAChat's `atts` and `uploading`). The worker takes a launch's request
   still running as the ready shell only while it is young and only when it carries the build the page decided on
   (`pa-fresh` carries `build`).
10. **G6: a save in flight or failed is busy, one backstop in the shell (review of fix/busy-gaps).** A FAILED save
   cleared each app's own mark (Tasks' `saving`, Productivity Hub's `hubSaving`, Sunday Study's open editor), and
   Diabetes and the Bible never had one: Diabetes, tried on the test machine (Chromium and WebKit): the node answered its
   save with a 500, PABusy said idle, a return with a newer build reloaded the page and the reading was gone. A first fix
   counted saves inside PAStore; it covered only the apps that save through PAStore. Every app data write leaves its
   sandboxed page through the shell's broker (the page has no network: `APP_CSP` connect-src 'none'), so the record is
   there, with no code in any app: `appFrameSave` (web/app-frame.js) wraps the broker's write branches (`save-data`,
   `save-node`, `ink-add`) and keeps, per app page and path, the saves in flight and whether the NEWEST one failed. The
   shell's busy check (web/update.js `heldPages`) reads `appFrameUnsaved()`: busy until a later save of that path lands,
   the app is closed (a fresh frame, a fresh record; the leaving page counts while it is held for its last save), or a new
   page loads in the frame (`{pa:'here'}`; the old page and its edit are gone with it). A reload by the user's own tap
   clears it with the page. A write the broker refuses before sending (a bad path, no app, the node needed and offline) is
   never recorded. An ink add carries some strokes, not the whole note: it marks a failure but its success clears none.
   PAStore's own count is dropped (one mechanism; the broker sees every PAStore save). test/save-backstop-scan.test.mjs
   fails on any app write path that does not pass through it. Derived values (caches, tile values) are counted like any
   other write: a failed one only delays a reload by itself until the next success of that path. Three never get a later
   write by themselves, so a failure would hold the page busy until the app closes; they are exempt by exact path, since
   a reload loses nothing of the user's: `face.json` (the home tile's value, any app, rewritten after each save), Allergy's `pollen.json`
   (written once per check the user starts) and Daily Digest's cache (once per load or 刷新).

## Known limits
- G6: after a failed save the page stays busy until a later save of that path lands. Most apps do not retry by themselves
  (the Bible and PANote retry on a ladder that ends), so until the reader's next change of that file saves, or the app is
  closed, the page shows the line and never reloads by itself (the tap does). The Bible's reading history (`reading.json`) is
  counted too: a failed record holds the page until the next chapter's record lands (tried on the test machine). A Bible chapter whose mark failed and that
  the reader has left keeps the page busy until the app closes: the notice stays up too. A write refused by the node as
  too large never succeeds by retrying; the same applies. Uploads (`upload`, `meal-photo`) and Settings writes are not
  in the record: their failure is shown where they were made and nothing waits on them as an edit.

- **A page that stays open and in use keeps the old build** until the user taps "Update ready" or returns to the app.
  That is the price of never reloading under the user.
- The return to the page is a `visibilitychange`; a page restored from the back/forward cache without one is not a
  moment.
- **Before F1 the old page stayed usable for seconds after the decision** (measured 5.8 to 5.9 s on the test machine,
  Chromium and WebKit, shell held 8 s at launch: a press reached the old Journal 24 ms after the last check and the page
  was then reloaded under it; the ADR said 500 ms). Now: while the worker reads the new shell (up to update_ready_ms) the
  page stays usable, but any press, touch or key in that time stops the reload (the last check runs after the read).
  From the last check to the new page: measured 6 to 7 ms on loopback in both engines (the shell answered from the
  worker's memory), covered in the same task as the check. Not measured on an iPad or on a real link.
- The cover's taking of input is proven in a unit test (it is placed before the reload, in the check's task) and by the
  e2e invariant (no press after the last check reached the old page), but no e2e press ever landed on it: the old page
  was replaced within 7 ms. The stop path (`window.stop()` then the line, never a reload after it) was tried with a 1 ms
  commit limit in Chromium and WebKit (Playwright) on the test machine; not on an iPad.
- A shell slower than update_ready_ms is never taken by itself (the line), where before one reload landed on the device's
  copy. A box that lost focus and keeps its text only for a Save button (Brainstorm, Calendar, Church, Family, Rise) is
  not seen by the busy check; test/busy-typed-text.test.mjs lists them and fails on a new page with typed text that is
  neither watched nor reviewed.
- WebKit with the node unreachable: the page asked /api/build 4 times in 8 s (the return, two polls, PASync's
  reachability), the proxy saw 12 and 21 requests in two runs (the review saw 12). The rest are the browser's network
  layer trying a cut connection again, not a loop in the page: a probe of one fetch() against a server that cuts every
  connection reached it 3 times in WebKit and 2 in Chromium (tried on the test machine). Case e logs both counts and
  bounds the page's own.
- The e2e plays a return by setting `document.visibilityState` and sending the event (a headless tab cannot be hidden).

## Tests

test/auto-reload.test.mjs (the rule: each of a to e blocks; all true reloads; unreachable never; one per build; the
off switch; F1's order: the shell, then the last check, then the mark and the reload); test/auto-reload-cover.test.mjs;
test/update-ready-shell.test.mjs (the worker's ready shell, PACacheFirst.prepare, the two limits);
test/busy-typed-text.test.mjs (F2, with a scan of every app page); test/busy-gaps.test.mjs and test/busy-gaps-e2e.test.mjs
(G6, G7); test/broker-save-record.test.mjs and test/save-backstop-scan.test.mjs (item 10); test/shell-update.test.mjs;
test/stale-build-e2e.test.mjs (cases h to k: F1 and F2) and test/boot-first-e2e.test.mjs (real worker and cache,
Chromium and WebKit).
