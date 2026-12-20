# ADR 0067: A new build is taken by itself only at launch or on a return, never while the page is in use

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
6. Offline or the node unreachable: the read fails within its limit and nothing reloads. A reload whose new shell does
   not arrive (the node still serves the old one, or is stuck) lands on the device's copy; the mark of 2e then keeps it
   to the line. No loop.

## Known limits

- **A page that stays open and in use keeps the old build** until the user taps "Update ready" or returns to the app.
  That is the price of never reloading under the user.
- The return to the page is a `visibilitychange`; a page restored from the back/forward cache without one is not a
  moment. A tap in the up-to-500 ms the worker takes to confirm the reload (web/cache-first.js `beforeReload`) does not
  stop that reload; the checks of (c) and (d) ran just before it.
- The e2e plays a return by setting `document.visibilityState` and sending the event (a headless tab cannot be hidden).

## Tests

test/auto-reload.test.mjs (the rule: each of a to e blocks; all true reloads; unreachable never; one per build; the
off switch); test/shell-update.test.mjs; test/stale-build-e2e.test.mjs and test/boot-first-e2e.test.mjs (real worker
and cache, Chromium and WebKit).
