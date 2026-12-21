# ADR 0060: Cache-first reads, with a time limit on every read

Date: 2026-12-15 · Status: accepted (owner, 2026-12-15: decisions 1A, 2A, 3B, 4A as recommended in
docs/plans/cache-first.md part 4). Amends ADR 0026 section 5 and ADR 0029 section 1.

Terms: cache-first / 缓存优先 = show this device's copy at once, then ask the node. Network-first /
网络优先 = wait for the node, use the copy only if the node fails. Time limit / 时间上限 = the most
time a call may take before it gives up. Switch / 开关 = a config key read at use time.

## Context

On a slow or stuck link the app shows nothing for a long time, although the device already holds a
copy of the note. Measured headless in WebKit and Chromium (plan part 2, conditions there): a note
API that hangs shows no Journal text by 45 s; a link where everything hangs paints the shell at
about 30 s; an unreachable node never opens the Journal at launch. The cause is not network-first
as such: it is network-first with no time limit (`bundleFetch` in web/sw.js, `api()` in
web/index.html, and the other calls listed in plan part 5). Slack, Notion, Linear, SWR and the
Offline Cookbook all show the device copy first for user data, and pair it with a version check
and a safe edit rule (plan part 1, sources there).

## Decision

### 1. The owner's four decisions

1. **Shell: network-first with a short time limit, then the cache of the same build.** An old shell
   is never paired with a new app page: once the shell came from the cache, the app pages of that
   load come from the same build's cache. PAUpdate's `/api/build` read gets a time limit and prompts
   a reload when the build differs.
2. **Journal read-only preview from the device copy is allowed now** (P4), as an exception to the
   writing freeze. No other new Journal or ink feature rides on this exception.
3. **Typed edits on a cached copy (P6) are not in this work.** They come later, after the writing
   freeze lifts, with their own ADR, bound by the conflict rule in section 3.
4. **A newer copy never replaces a page the user is touching.** The page stays; one line shows
   `有新版本，点按显示 · Newer version, tap to show` (Chinese first). A page nobody touches may be
   swapped quietly. The line's text lives as ONE constant in the web file P4 adds (R3).

### 2. Hard rules for every phase

The phases are P0 to P5 in docs/plans/cache-first.md part 3.

You MUST:
- put each phase behind its switch (section 4), read at use time;
- make switch off restore today's behaviour exactly, and pin that with a test that runs the phase's
  flow with the switch off;
- give every READ a time limit;
- on a time limit, show a visible error (R5), leave no request running, and block no later call
  (R19);
- keep the shell's read limit shorter than the app's own 20 s read deadline, so the app never gives
  up first and leaves the shell request running (plan attack 7);
- treat the copy shown before the node answers as read-only for typed text AND ink;
- let a dirty local row (PALocalSave, web/local-save.js) and a queued mirror row (web/offline-client.js)
  always win over a fetched copy;
- show a cached copy of a note only when the whole note is in the mirror; otherwise read the node
  under the P1 time limit;
- give every chosen number a comment saying why and whether it was measured or guessed;
- keep R4: an over-budget file takes only bug-size additions with a TODO naming its split seam; a
  new responsibility goes in a new file.

You MAY NOT:
- abort a write or save because of a time limit. A write that runs out of time means "unknown": the
  row stays queued or dirty and is sent again (plan attack 2). The existing `offline.sync_timeout_ms`
  of ADR 0056 already works this way and is unchanged;
- make a cached copy a save base, or mark a path "known" from a cached copy (makeReader in the
  notes app);
- lose or overwrite an edit;
- swap a page under the pen or under the user's finger (decision 4);
- store a late network answer in the cache of a different build than the one it carries.

P0 (reproduce the "text drawn wrong, then right" symptom) is a bug fix with no new behaviour, so it
has no switch; its rollback is a revert.

### 3. The owner's conflict rule (binds the later P6 and its ADR)

When an edit made on an old cached copy conflicts with newer data, the app shows the conflict to the
user. It offers a merge when a merge is possible. When a merge is not possible, the user chooses
which version to keep. Today (ADR 0029 section 3) the app keeps both and appends the loser as a
`冲突副本 · Conflict copy` page without asking. The P6 ADR MUST say what merges by itself (for
example ink strokes added on both sides) and what needs the user's choice (the same typed line
changed on both sides). Until P6, typed text on a cached copy stays locked.

### 4. The switches (one location)

All keys live under `offline.*` in `OFFLINE_DEFAULTS` and `offlineSettings()` in lib/offline.mjs,
the existing home of the offline tunables (R3). The node serves them on `/api/offline-config`, which
the shell already reads at boot and on each return to the page. In web/ the key names appear in ONE
reader in the new file P1 adds (`web/cache-first.js`); a test pins that its key list equals the
switch keys in `OFFLINE_DEFAULTS`. Each key enters `OFFLINE_DEFAULTS` in the phase that first uses
it. Until the node answers, the shell uses the OFF value, so no client copy of a default exists.

| Key | Phase | Type | ON value when the phase ships | OFF value = today |
|---|---|---|---|---|
| `offline.shell_timeout_ms` | P1 | whole ms, 0 allowed | 2000 | 0 |
| `offline.read_timeout_ms` | P1 | whole ms, 0 allowed | 10000 | 0 |
| `offline.persist_storage` | P1 | boolean | true | false |
| `offline.boot_last_app_first` | P2 | boolean | true | false |
| `offline.bible_verses_first` | P3 | boolean | true | false |
| `offline.journal_preview` | P4 | boolean | true | false |
| `offline.data_etag` | P5 | boolean | true | false |
| `offline.bible_loading_ms` | Bible open (2026-12-20) | whole ms, 0 allowed | 400 | 0 (the Loading line at once) |

- `shell_timeout_ms`: how long `bundleFetch` waits for the node before the cache of the same build
  answers. 2000 is GUESSED (the plan's 1.5 to 2 s, the high end so a fast link always wins; the shell
  took 35 to 40 ms on a fast loopback link, measured). The worker cannot fetch the config itself: the
  shell hands both limits over in a separate `pa-cfg` message (riding on the config reads the shell
  already makes, so the switch off adds no request), and the worker stores them in its own cache
  `pa_cfg` (`/__pa/cfg`) so a worker that stops and starts keeps them; a worker holding no value
  uses 0 and never creates `pa_cfg`. A change therefore applies from the next load.
- `read_timeout_ms`: the limit on reads with no device copy (`api()` reads, `relayCall` reads,
  `fetchText`, `fetchJson`, `fetchBytes`, `bibleFetch` misses, PAUpdate's `/api/build`,
  `fetchBuild`). 10000 is GUESSED; it MUST stay below the app's 20 s read deadline (section 2).
  Writes never use it. It covers GET and HEAD until the answer STARTS (the headers), not the body.
  A caller's own signal (the offline re-check's deadline, `PALocalSave.fetchConfig`'s) stays wired
  through the body, so a node that sends headers and then stalls is still cut by that caller's limit.
  PAUpdate's `/api/build` check passes its own whole-call limit (web/update.js UPDATE_CHECK_MS, 20 s), body too.
  A read past it is aborted and fails with code `timeout`, never `network`, so it never falls back
  to a mirror copy and no cached copy becomes a save base. `websearch` opts out (the node's own
  search runs up to 15 s).
- `persist_storage`: call `navigator.storage.persist()` once in the home-screen app (plan "Also").
- `boot_last_app_first`: open the last app before the boot loaders, on the `srcdoc` route while the
  device is offline, or for that early open while the sign-in ping is undecided and the shell race
  is off (fixes the offline launch bug, plan case e). With the race on, a shell from the cache takes
  `srcdoc` by itself (attack 1) and a shell from the node keeps the probe's route: `srcdoc` downloads
  the whole page before it shows, and on the slow link (plan case b) an early `srcdoc` open painted
  the Journal at 6.6 s against 4.1 s on the `src` route (measured, WebKit, 3 runs).
  How P2 keeps sign-in safe (web/boot-first.js): the early open needs a session and a remembered
  account on the device, so a first run and a signed-out boot open nothing. The app gets no broker
  answer until ensureToken's ping is decided (the same account, or no node at all); a refused
  session or another account closes the app before the sign-in dialog and drops its waiting
  requests. After the loaders, an app gone from the node's list goes Home and is forgotten, and the
  app's most-recent order and prefs are applied then (the profile was not loaded at the open).
- `bible_verses_first`: draw the cached chapter, then read the verse notes.
- `journal_preview`: show the mirror copy of the Journal index and last note as a read-only preview.
- `data_etag`: `/api/data` answers an ETag (a hash of the assembled text it sends) and a 304 on a
  matching `If-None-Match`; read by the node per request. A client with no tag gets 200 as today.

The two timeout keys accept 0, so their validation differs from the `pos()` helper in
`offlineSettings()` (which refuses 0); a value below 0 or not whole is refused at config load.
These names replace the plan's earlier single `offline.net_timeout_ms`, so the shell race and the
read limits can be rolled back separately.

### 5. Amendment to ADR 0026 section 5 ("No service worker")

ADR 0029 already added a service worker. Section 5 now reads: the shell page is fetched
network-first with the time limit `offline.shell_timeout_ms`; when the node does not answer in time,
the cache of the same build answers. "Never a stale shell online" still holds whenever the node
answers within the limit. On a link slower than the limit, the last build's shell may run until the
next open; that load's app pages then come from the same build's cache, and PAUpdate (now under
`offline.read_timeout_ms`) prompts a reload once it sees a different build. Section 4 (HTML is
`no-cache`) is unchanged.

### 5a. How P1 keeps an old shell off a new app page (plan attack 1)

- `sendHtml` (web.mjs) sends the header `x-pa-build` (the URI-encoded build id) on every HTML page.
  The worker stores a late answer only in the cache of the build that header names.
- After a cached shell the worker records `run={build,cached:true}` in `pa_cfg`; app pages then come
  from that build (the node's answer when it carries the same build, else the cache, else a
  "a new version is out, reopen the app" page). A cached shell carries the mark
  `<meta name="pa-shell" content="cache">` (not stored), and such a shell loads app pages through the
  worker (the `srcdoc` route): Chromium sends a sandboxed frame's own navigation past the worker.
- PAUpdate checks at boot when the switch is on. Its reload first sends `pa-fresh`: the next shell
  load waits for the node under `read_timeout_ms` instead of `shell_timeout_ms`, reusing the shell
  request still in flight (Chromium's cache lock serializes two requests for `/`). After such a
  reload the boot check only shows the update line, so a link that misses even the read limit
  cannot loop on reloads.

### 6. Amendment to ADR 0029 section 1 ("network-first for HTML")

"The cache answers only when the network failed" becomes: the cache answers when the network
failed, or when it did not answer within `offline.shell_timeout_ms` (switch on). The late network
answer still fills the cache, but only the cache of the build it carries. Reads of user data may be
answered first from the device copy (P3, P4) under the rules of section 2; the node's answer then
replaces the copy unless the user is touching the page (decision 4). Writes are unchanged.

## Consequences

- On a stuck or slow link the shell, the last app, Bible verses and the last Journal note open from
  the device; an error line replaces a blank screen. Estimate, not measured: note text in about 0.3 s.
- On a link slower than 2 s, a device may run the previous release until its next open.
- A stale Journal index or note may be on screen until the node answers; typed text and ink stay
  locked meanwhile, so no edit is built on it.
- Seven new keys under `offline.*`; each off value is today's behaviour.
- A note check on a slow link costs one small 304 instead of the whole note when nothing changed (P5).
- Left out: typed edits on a cached copy (P6, own ADR); a real iPad run (not available; each phase
  is tried in WebKit and Chromium headless).

## P5 as built · 数据标签 (2026-12-16, feat/cache-p5)

- Switch `offline.data_etag` (boolean, on by default), read by the node per request (lib/data-etag.mjs, the GET
  `/api/data` route in web.mjs) and by the shell at each read (web/cache-first.js `dataTag`). Off: no tag header, a
  matching If-None-Match still gets the whole 200, the shell sends no tag and touches no hint: today's answers.
- The tag is web.mjs `etagOf` (the shell page's own tag function, R3) of the exact bytes the route sends: the assembled
  text of a paged note, else the file's own bytes. Never a file time. Equal tag means equal bytes, so every write that
  changes what a reader gets changes the tag, whatever made it. test/data-etag.test.mjs finds the routes that call an
  app-data writer by a scan of web.mjs (save-data, save-pages, restore-data, and the held-ink import inside the read)
  and tries each one, plus a write on disk by no route (the AI's file tools). Known limit of the scan: it reads
  web.mjs as text; a writer called through a new helper name is caught only if that helper is in its list.
- Auth: the route runs after `userFor`, so a caller with no session or a bad one gets 401 with no tag, never a 304
  (tested, also for a path that does not exist). If-None-Match uses weak comparison (RFC 9110), so a proxy that
  weakens the tag still gets a 304. The 304 keeps `no-store`. The home-node pairing (CORS) exposes `etag` with the
  switch on.
- The shell (web/offline-client.js): a mirror row holds `etag` only when its text came from a node read; any other
  write of the row (a save, a queued save, a new text from the node with no tag) removes it, so a 304 to a row's tag
  proves the node holds that row's text. Such a row is the node's own text, so it may be a read base (ADR section 2
  is about copies the node has not confirmed). The tag goes out from a hint in localStorage (`pa_data_tags`, at most
  200 entries, guessed), not from a store read: reading the 530 KB row first cost WebKit about 27 ms on an offline
  launch (measured). A 304 is trusted only when the row holds that same tag; else the note is read again untagged.
  A stale hint so costs a 304 round trip plus the 200, once: the miss drops it, and a row leaving the warm set (or
  found gone on the node) drops its hint with it (review r1: with the default 40-file warm set and a 110-note Journal,
  evicted notes with live hints were the normal case, and each open paid both trips).
  The tag is bound to the row it was given for (`etagAt`: the row's ts and text length then). An older shell sharing
  the IndexedDB (a tab or home-screen app across a deploy, a rollback) swaps text and ts by spreading the row, which
  would keep `etag` beside text it does not name; the binding breaks there, so that tag is never sent or trusted.
  A queued row never sends a tag. The app never sees the tag. The `fresh` check behind a day turn sends it too.
- Measured (Mac mini, headless Playwright 1.58.2, 820x1180, throwaway node with 110 generated notes, last note
  529,512 bytes with 12 pages and 2 photos, warm reopen into the Journal, the plan's shaping proxy; time to the note
  unlocked for writing; median of 3 runs for b and c, 5 for a and e, 1 for d and f). origin/main → P5:
  | Case | WebKit | Chromium | data bytes on the wire to the unlock |
  |---|---|---|---|
  | a. fast link | 268 → 264 ms | 164 → 161 ms | the note's read is a 304 |
  | b. +400 ms per request, 1.5 Mbps | 7.83 → 7.21 s | 2.42 → 1.79 s | 108 KB → 0 |
  | c. data API +3 s | 3.27 → 3.25 s | 3.19 → 3.17 s | 108 KB → 0 |
  | d. data API hangs | never unlocks (both) | never unlocks (both) | none |
  | e. node unreachable | 244 → 220 ms | 139 → 135 ms | none |
  | f. everything hangs | never (both) | never (both) | none |
  The copy (P4) shows at the same time on both builds; P5 changes only when the node's answer lands.

## P4 as built · 日记启动预览 (2026-12-15, feat/cache-p4)

- Switch `offline.journal_preview` (boolean, on by default; off = the same reads in the same order as before).
- The shell answers a `peek:true` data request from the device only (newest unsynced local row, else the mirror),
  never the node, and never marks a path known in `makeReader` (web/cache-first.js `peek`). It stays behind the P2
  sign-in gate.
- The Journal reads the list from the node and, beside it, peeks the list and the last note. A copy is shown only when
  the whole note is on the device (web/note-launch.inline.html). The copy is strict read-only: no pen, no typing, no
  list writes (`S.copyIdx`), and the curtain says "Updating…".
- The node's answer replaces the copy when the pages are the same or the reader did not press the page. Otherwise the
  page stays and one line offers the new copy ("有新版本，点按显示 · Newer version, tap to show"); the line is not a
  control with its own setting, so no first-use tip.
- After the read limit the copy stays read-only and says why. The cached copy is never a save base.
- The copy asks the node for no photo until the note's read settled (placeholders meanwhile): on a 1.5 Mbps link the
  photos' bytes shared the link with the note's read and the pad unlocked about 0.65 s later than on origin/main.
- Bible note: not on this path; its first read is P3 (`bible_verses_first`).
- Review round 1 (2026-12-16): the pen unlocks only when both the note's read and the list's read answered (a list read
  that then failed made every save refuse ink the pad had taken); while the list is the copy, New, open, rename,
  bookmark, delete and a summary's save wait for it with a notice. A touched copy whose pages on screen did not change is
  swapped quietly (the pen was held behind the line when only another page changed); when the page on screen changed,
  the curtain says the pen waits for the line's tap. The title is set from the node's last note only when the pad
  shows it. The node's read of the picked note starts when the copy picks it, not after the copy is drawn.
- Review round 2 (2026-12-16): the node gets a 100 ms head start (`GRACE_MS`, guessed) before the big note is read from
  the device and drawn. On a fast link the copy's reads and drawing shared the main thread with the node's answers and
  the pen worked 7 ms later than on origin/main (timed inside the page); with the head start no copy shows when the list
  answers in time, and the pen works at the same time as origin/main or sooner. Cost: on a slow link the copy shows up
  to 100 ms later (Chromium, 1.5 Mbps: 1.11 s instead of 1.02 s; the pen still works at 1.88 s against 2.35 s).

## P3 as built · 经文先显示 (2026-12-16, feat/cache-p3)

- Switch `offline.bible_verses_first` (boolean, on by default). The Bible asks the shell for it with a `cf-flags`
  broker request, answered from the shell's memory (web/cache-first.js `flags()`, before the sign-in gate, never the
  node). Only the boot's first chapter load waits for the answer (beside the reading-history read); later loads use the
  last answer at once and ask again, so a switch change applies from the next chapter load. Why: after the first load,
  `load()` must reach `loadAnn()` with no await between (its read gate; a Pencil stroke in that window would be saved over
  the chapter). Switch off: the same broker requests in the same order as before (test/bible-first.test.mjs runs
  origin/main's `load()` beside the branch's; the node's requests are compared in a browser too).
- Switch on (web/bible-first.inline.html `run`): the chapter's text request goes out first (the worker answers it from
  the Bible cache), the verse notes read right behind it. The text is drawn when it answers; the notes, dots, marks and
  ink of THIS chapter when they land. `_loadSeq` and loadAnn's `_annSeq` drop a superseded load, so a chapter switch
  during a slow note read never shows another chapter's notes or ink. `load()` still resolves after both, so a caller
  that opens a note after a jump finds it.
- The notes are read from the node, not with `fresh`: the Bible writes the whole chapter object from ANN, so a device
  copy in ANN would become a save base (section 2).
- Lock, not queue, while the verses wait for their notes (`notesWait`): the pen takes no stroke (the ink layer's
  `enabled()` is already false while ANN_LOADING, so nothing is drawn and nothing drawn is lost), a tap or a long-press picks no verse,
  Ask AI and Note open nothing (review round 1: a long-press opened a new thread on the empty ANN.chat that was never
  linked to its verse), a highlight is refused before ANN changes, and `saveAnn()` refuses; each shows one line,
  `笔记加载中，稍候再写 · Notes are loading — write in a moment`. A queue would need a merge of each edit kind into the
  chapter file read later; the Bible has none (the Journal has one for ink only, ADR 0057). The wait ends when the read
  lands, at most the read limit; a failed read blocks writes as before.
- Left: the boot still waits up to 1.5 s for reading.json before any verse; with the data API slow this is now most of
  the verses' delay (docs/TODO.md).
- Measured (Mac mini, headless Playwright 1.58.2, 820x1180, throwaway node with generated notes, warm reopen into the
  Bible on John 3 with one verse note, the plan's shaping proxy; verses / the note's dot, median of 3 runs for a to c and
  of 5 for the fast-link rerun, 1 run for d to f). origin/main → P3:
  | Case | WebKit verses | WebKit notes | Chromium verses | Chromium notes |
  |---|---|---|---|---|
  | a. fast link (5 runs) | 189 → 201 ms | 190 → 213 ms | 144 → 146 ms | 145 → 147 ms |
  | b. +400 ms per request, 1.5 Mbps | 7.56 → 7.15 s | 7.57 → 7.57 s | 2.30 → 1.78 s | 2.30 → 2.29 s |
  | c. data API +3 s | 4.65 → 1.64 s | 4.65 → 4.65 s | 4.65 → 1.64 s | 4.65 → 4.64 s |
  | d. data API hangs | 12.65 → 1.64 s | 12.65 → 11.64 s (unreadable) | 11.64 → 1.64 s | 11.65 → 11.64 s (unreadable) |
  | e. node unreachable | 131 → 132 ms | same | 130 → 130 ms | same |
  | f. everything hangs | 22.1 → 13.1 s | 22.1 → 23.1 s (unreadable) | 22.1 → 12.1 s | 22.1 → 22.1 s (unreadable) |
  In c and d the 1.64 s left is the boot's reading-history wait (1.5 s). In a, WebKit's dot came about 20 ms later
  (the verses are drawn in their own step); an earlier 3-run batch of the same case had both within 2 ms of origin/main.

## Bible opens from this device · 圣经从本机打开 (2026-12-20, fix/bible-open-from-device)

Owner report (real iPad): opening the Bible "briefly displays loading the bible verses, but I expect the bible should
have already been available in the iPad cache". Measured first: the chapter text was never the wait (the worker's
BIBLE_CACHE answers in a few ms, no /api/bible request). The cold open waited for (a) the sign-in gate, which held kind
`bible` in the shell broker until the ping answered, then (b) reading.json (which chapter was read last), capped at
1.5 s; past the cap the DEFAULT chapter (John 3) opened and the last one was lost.

- Shell broker: kind `bible` (public text) is answered before `PABootFirst.gate`, like `cf-flags`. A miss goes to the
  node, whose own sign-in check on /api/bible is unchanged; a page closed by a refused sign-in gets nothing
  (`PABootFirst.closed`). Every data, peek and ink kind stays behind the gate (test/bible-open-device.test.mjs scans the
  broker; `pref` and `open-url` were before it already).
- The place (round 2, after review: the first design wrote it on every text request, so a passage insert or another
  app's lookup moved it, and each boot re-stamped it): `pa_bible_place` (web/sw-client.js, one key) holds
  `{uid, book, chapter, at}`, a MIRROR of the Bible's reading-history record. When PAReadingHistory records a chapter (open
  4 s, or scrolled), its `onRecord` hands the Bible that very entry, and the Bible sends the same `{book, chapter, at}` (the
  `at` that goes into reading.json) as kind `bible-place`. The broker keeps it only from the Bible's own frame, behind the
  sign-in gate, for the signed-in account. One writer, one moment; a text request never writes it (`noteBook` feeds only
  the prefetch's book, as before); a boot never writes it. The shell hands it to the Bible on its `cf-flags` answer
  (`place`) only when `uid` is the account this page speaks for (the signed-in one, or before the ping the one this device
  remembers with its session). Another account, or no session: nothing.
- The Bible's boot draws that place at once. reading.json is still read: a record of the same kind, so when its last entry
  is LATER (another device read on since) it wins. Already in when the shell answers: drawn first (no jump). Arriving
  later: ONE ordinary goChapter, only while the reader has done nothing at all (`PABibleFirst.untouched`: no pointer or
  pen down, touch, wheel, key, typing or scroll on the page, checked in the capture phase, so never inside a stroke) and
  no load or navigation began. Known limit: device clocks; a device whose clock is behind loses that comparison. No place
  (first run, another account): today's boot, 1.5 s cap included.
- Display only: a chapter load shows its Loading line only when the text is not there within `bible_loading_ms`
  (400, GUESSED; a cached chapter change answered in 3-18 ms, measured below). A real miss still says Loading. ONE source:
  the page has no number of its own; the first paint's line is hidden and the boot's first load shows it after the
  shell's answer (no answer, or an older shell: 0, the line at once, as before).
- Unchanged: notes are a node read; the P3 lock (notesWait, ANN_LOADING, the saveAnn refusal); no device copy of notes.
- Measured (macOS test machine, headless Playwright, 820x1180, throwaway node with generated notes; the device warmed
  so Romans 8, 9 and 12 are in the worker's Bible cache and Romans 8 is the last chapter READ (this device's place and
  reading.json's last record); EVERY node answer held D; 1 run each; test/bible-open-device-e2e.test.mjs MEASURE).
  Loading visible / time to verses, origin/main (measured in round 1) → this change (round 2, re-measured the same day):
  | D | Chromium open | Chromium chapter change | WebKit open | WebKit chapter change |
  |---|---|---|---|---|
  | 0 | 71 ms / 138 ms → 0 / 123 ms | 2 / 3 ms → 0 / 4 ms | 121 / 203 ms → 0 / 144 ms | 5 / 6 ms → 0 / 5 ms |
  | +300 ms | 614 ms / 1.33 s → 0 / 0.79 s | 9 / 12 ms → 0 / 13 ms | 619 ms / 1.35 s → 0 / 0.81 s | 9 / 12 ms → 0 / 11 ms |
  | +1500 ms | 4.53 s / 7.65 s, John 3 (last chapter lost) → 0 / 3.19 s, Romans 8 | 8 / 18 ms → 0 / 9 ms | 4.52 s / 7.67 s, John 3 → 0 / 3.21 s, Romans 8 | 7 / 9 ms → 0 / 14 ms |
  The time left is the app page itself, fetched from the node under the P1 race (it answered at 0.70 s and 3.1 s, with
  the ping); docs/TODO.md.

