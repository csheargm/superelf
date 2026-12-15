# superelf: cache-first reads (research and plan)

Date: 2026-12-15. Code: read at 2843ec8 (v5.69.15). No code was changed.
Status: approved by the owner 2026-12-15, decisions 1A, 2A, 3B, 4A (part 4). Rules and switch names: docs/adr/0060-cache-first-reads.md.
Tags: [code] = read in the code. [src] = from the URL given. [meas] = measured headless on a desktop Mac test machine (conditions in part 2). [nv] = not verified.
Terms: cache-first / 缓存优先 = show this device's copy at once, ask the node behind it. Network-first / 网络优先 = wait for the node, use the copy only if the node fails. Timeout / 时间上限 = the most time a call may take before it gives up.

## 1. Answer to the owner's question

1. Others do it for reading user data: Slack boots from its IndexedDB copy with no network on the critical path (https://slack.engineering/service-workers-at-slack-our-quest-for-faster-boot-times-and-offline-support/); Notion races its local copy against the API on page navigation (https://www.notion.com/blog/how-we-sped-up-notion-in-the-browser-with-wasm-sqlite); Linear keeps a local database per client (https://linear.app/now/rebuilding-delta-sync-read-path); SWR serves the cache first and refreshes on focus and reconnect (https://swr.vercel.app/docs/getting-started); Google's Offline Cookbook recommends "cache then network" for content (https://web.dev/articles/offline-cookbook). [src]
2. You are right for reading notes and Bible notes. Waiting on the network first is the pattern the Offline Cookbook calls a quick fix that hurts slow links. [src]
3. Limit one, the shell after a deploy: a cache-first page shell runs one release behind until a reload (https://developer.chrome.com/docs/workbox/handling-service-worker-updates). Google's advice for the shell is network-first with a short timeout, then the cache. [src]
4. Limit two, edits on stale data: every app above pairs the copy with a version check and a safe edit rule (PouchDB refuses a save on an old base, https://pouchdb.com/guides/conflicts.html). Cache-first without that rule loses edits. [src]
5. The real bug today is not "network-first". It is network-first with no timeout at all, so a stuck network shows nothing. [code: web/sw.js:61, web/index.html:446]

## 2. What superelf does today, and the wait in each case

Today [code]:
- Shell `/` and app pages: network-first in the service worker (`bundleFetch`, sw.js:59-66). The cache answers only when the fetch throws. No timeout.
- Boot runs in series: ping, then models, then profile, apps and conversations; only then the last app opens (index.html:2876-2898). A hang never throws, so the boot waits.
- Journal launch: index read, then note read, both through `api()` with no timeout. The app's own 20 s deadline is the only limit (notes:134). The launch never shows the device copy, even when the warm-set mirror holds it.
- Bible: verses wait for the note read `loadAnn()` (bible:771) before the chapter, which is cache-first in BIBLE_CACHE (sw.js:71-79).
- Day turns in the Journal already show a cached preview (mirror peek 150 ms, VISITS memory), then refresh. This is the "prefetch" the owner remembers.
- The freshness check downloads the whole note and compares the text (offline-client.js:178). `/api/data` has no ETag (web.mjs:2245).

Measured wait [meas]. Conditions: a desktop Mac test machine, headless Playwright 1.58.2, WebKit and Chromium, 820x1180, throwaway node, 110 notes (6.5 MB), opened note 529,512 bytes with 12 pages and 2 photos, warm reopen (worker in control, warm set filled), loopback shaping proxy, each run capped at 45 s. Journal: median of 3 (2 for d/e/f). Bible: 1 run. Not an iPad, not a remote VPN link.

| Case | Journal text, WebKit | Journal text, Chromium | Bible verses, WebKit / Chromium |
|---|---|---|---|
| a. fast link | 0.28 s | 0.21 s | 0.18 / 0.16 s |
| b. +400 ms per request, 1.5 Mbps | 9.3 s | 4.6 s | 8.0 / 3.9 s |
| c. note API +3 s | 6.3 s | 6.2 s | 4.7 / 4.7 s |
| d. note API hangs | not shown by 45 s | not shown by 45 s | 21.7 / 21.7 s |
| e. node unreachable | Journal never opens (shell 35 ms) | Journal never opens (shell 40 ms) | never opens at launch |
| f. everything hangs | shell paints at 31.2 s, no text by 45 s | shell at 30.1 s, no text by 45 s | not run |

Case e is a bug [meas, cause in code]: the last app opens before the 3 s route probe settles, takes the `src` route, the frame fails, and after 15 s the shell goes Home and forgets the last app (web/last-app.js:30, 63; web/sw-client.js:12, 196). Opened by hand after the probe, the note shows from the mirror in 0.14 s (Chromium) and 0.22 s (WebKit). On the iPad: [nv].

Estimate, not measured: with the device copy shown first, note text in about 0.3 s in every case.

## 3. The plan in phases

Each phase ships alone behind a config switch read at use time (switch off = today's behaviour). One ADR comes first; it amends ADR 0026 section 5 and ADR 0029 section 1.
Rule for all phases: the copy shown while the node has not answered is read-only for typed text. Reads get time limits; writes never get an abort (see "Attack results" below).

**P0. Reproduce the "text drawn wrong, then right" symptom.** Size: small.
- Owner sees: day-turn previews match the final text.
- Likely cause [nv]: the preview canvas `drawText` wraps lines differently from the live text layer (web/note-ui.inline.html:2405 vs 2770). Second possibility: the preview copy is older than the node's text.
- Risk: none. Test: screenshot preview and final page for a typed page at 820 and 390 px. Rollback: revert. This is a bug fix, so it fits the writing freeze.

**P1. Time limits on every read, and a timed shell race.** Size: medium.
- Owner sees: on a stuck or very slow network the shell and the last app still open from the device; an "Offline" line appears instead of a blank screen.
- What: `bundleFetch` races the network against a timeout (guess 1.5 to 2 s), then answers from the cache of the same build; the network answer still fills the cache for next time. Read calls in `api()` users, `relayCall` reads, `fetchText`, `fetchJson`, `fetchBytes`, `bibleFetch` get a deadline (guess 10 s for a read with no copy). On timeout: visible error (R5), no request left in flight, later calls not blocked (R19).
- Risk: a link slower than the timeout gets the old shell after a release. It must never pair an old shell with a new app page; see attack 1.
- Test: shaping cases a to f in WebKit and Chromium; a deploy while the link is fast must show the new shell on first load. Rollback: the P1 switches (ADR 0060 section 4).

**P2. Boot order and the offline launch bug.** Size: medium.
- Owner sees: the last app opens at once, before ping and the model list finish; offline launch opens the Journal instead of going Home after 15 s.
- What: open the last app from the remembered app list before the series of loaders; use the `srcdoc` route while the probe is undecided or the device is offline.
- Risk: the app opens before sign-in is known. Test: first run, signed-out boot, sign-in, offline launch, iOS Simulator. Rollback: the P2 switch (ADR 0060 section 4).

**P3. Bible: verses before notes.** Size: small.
- Owner sees: verses in about 0.2 s; verse notes appear a moment later.
- What: draw the cached chapter, then `loadAnn()`; ask the mirror with `fresh` (bible:161).
- Risk: low; ink must still load for the chapter on screen only (the `_loadSeq` guard). Test: case d, chapter switch during a slow note read. Rollback: switch.

**P4. Journal launch preview from the mirror.** Size: medium.
- Owner sees: the index and last note at once, read-only for typed text, with a small "updating" state until the node answers; no redraw if the node's copy is the same (`samePages`).
- What: pass the mirror copy of `journal.json` and the last note as the preview, the same way `openNow` already does for day turns.
- Rules: a cached copy never marks a path "known" in makeReader (notes:157-158). A page the user is touching is never swapped; show one line instead, "有新版本，点按显示 · Newer version, tap to show". Show a copy only if the whole note is in the mirror (the Notion rule); else read the node under the P1 deadline.
- Risk: a stale index on screen; touches the Journal, so the owner must confirm the writing freeze allows a read-only path. Test: two devices (A edits page 3, B opens its old copy, B shows A's text after the check, nothing lost). Rollback: switch.

**P5. ETag and If-None-Match on `/api/data`.** Size: medium (server change).
- Owner sees: faster background checks on a slow link (one small 304, not 530 KB).
- What: the tag is a hash of the assembled text the server sends (not a file time, since the page store builds the text from several files [code: web.mjs:2243]).
- Risk: a tag that misses a write hides newer text. Test: two devices, write then check, and a test that every write path changes the tag. Rollback: switch; a client with no tag gets 200 as today.

**P6. Later, own ADR: typed edits on a cached copy.** Size: large. Waits for the writing freeze to lift.
- Save base = the mirror row the edit began on. If the node changed since that base, merge per page with rule A (web/offline-merge.js); a page changed on both sides gets a conflict copy. Never plain last-writer-wins on a stale base.

Also: call `navigator.storage.persist()` once in the home-screen app (WebKit spares a persisted origin from eviction, https://webkit.org/blog/14403/updates-to-storage-policy/) and keep the `offline.warm_files` cap. [src]

### Attack results (both plans checked against the code)

1. Mixed versions after a deploy (both plans). If the shell race times out and serves the old shell, but an app page answers from the network in time, an old shell runs a new app page. PAUpdate cannot save this on a stuck link, because its `/api/build` call has no timeout either (web/update.js:80). Fix: once the shell came from the cache, app pages come from the same build's cache; PAUpdate gets a deadline and prompts a reload when the build differs.
2. Aborting writes (both plans say "every shell fetch gets a deadline"). An aborted save may still have reached the node. A timeout on a write must mean "unknown": keep the queued row and resend; never abort-and-forget. Deadlines go on reads only.
3. "Swap when the node's copy is newer" (plan 1). There is no version on `/api/data` today, so "newer" cannot be known, only "different" [code]. A dirty local row (PALocalSave, web/local-save.js:262) and a queued mirror row (offline-client.js:161, 177) must always win over a fetched copy. Revalidate already refuses to swap a queued row; keep that.
4. "Swap the whole page in place, no toast" (plan 2). Unsafe if the user is writing ink on that page (heldInk). Follow plan 1: never swap the page under the pen.
5. "No write is blocked while a mirror copy is on screen" (plan 2). That unlocks typed text, which is P6. Before P6 typed text stays locked (note-ui:5745-5767).
6. Plan 2 cites `fetchText` at sw-client.js:111. The helper is at web/sw-client.js:260; line 108 and 55 are its callers.
7. Double deadlines. The app's 20 s read deadline wraps postMessage, not the shell fetch, so today a timed-out read leaves the shell request running [code]. The shell deadline must be shorter than 20 s, or the app gives up first and the request lingers.

## 4. Decisions for the owner

1. Shell after a deploy: either (A) network-first with a short timeout, cache on timeout (fast on bad links; on a link slower than the limit you may see the last release until the next open), or (B) full cache-first shell with an update prompt (always instant; one release behind after every deploy). Recommend A: it keeps ADR 0026 "never a stale shell online" whenever the node answers in time.
2. Journal under the writing freeze: either (A) allow P4 now as a read-only path, or (B) wait for the freeze to lift. Recommend A: it adds no new writing feature and typed text stays locked.
3. Typed edits on a cached copy (P6): either (A) never, typed text waits for the node, or (B) later with per-page merge and conflict copies, its own ADR. Recommend B, after the freeze lifts.
4. A newer copy arrives while reading: either (A) swap quietly unless the page is touched, then show a one-line "tap to show", or (B) always swap at once. Recommend A (Offline Cookbook: do not replace content the user is using).

### Owner rule on conflicts (2026-12-15)

When an edit made on an old cached copy conflicts with newer data, the app shows the conflict to the user. It offers a merge when a merge is possible. When a merge is not possible, the user chooses which version to keep. Today (read in ADR 0029) the app keeps both and appends the loser as a "Conflict copy · 冲突副本" page without asking. This rule binds P6 and its ADR: P6 must say what merges by itself (for example ink strokes added on both sides) and what needs the user's choice (the same typed line changed on both sides).


## 5. Calls with no time limit today (R19 bugs) [code]

- web/index.html:446 `api()`: bare fetch. Users that block boot: ping 749 (awaited at 794), `/api/models` 861 (awaited at 2887), loadProfile web/settings.js:4, loadApps 1235, loadConvos 518, all awaited at 2893. Also `relayCall` 1574 (every app read and write: data, bible, attach-url).
- web/index.html:801 `/api/setup-status` (awaited in ensureToken).
- web/index.html:797 and 813 `swSignedOut` POST (797 awaited at boot when signed out).
- web/index.html:774 and 785 sign-in and setup POSTs (user-started; still no limit).
- web/sw.js:61 `bundleFetch` (shell and app pages; case f: 30 s blank).
- web/sw.js:75 `bibleFetch` on a cache miss.
- web/sw-client.js:260 `fetchText` (srcdoc route app page), 262 `fetchJson`, 263 `fetchBytes` (prefetch).
- web/update.js:80 `/api/build` (PAUpdate; does not block boot, but cannot detect a deploy on a stuck link).
- web/offline-origin.js:43 `fetchBuild` (reachability check of a node name).
- Has a limit already: ping re-check 8 s (index.html:755), route probe 3 s, app reads 20 s, Bible chapter 10 s. web/usage.js:24 is fire-and-forget keepalive (low risk). web/settings.js:417 restart poll has an outer deadline.
