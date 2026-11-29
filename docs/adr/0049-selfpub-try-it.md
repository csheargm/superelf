# ADR 0049 — 试用 · Try it: the owner previews an unpublished core change

Status: accepted (2026-11-27); §4–5 revised 2026-11-28 (try first, then Publish)

## Context
A core change (ADR 0044) is written by the main chat's agent in the checkout `<selfpub_root>/repo`, on
branch `self/<date>-<id>`. Before Publish the owner had only the server's two iPhone shots of Home
(lib/selfpub/render.mjs). Two gaps:
1. The shots were wrong for a change that ADDS a shell part (a new `web/skin.js`): the page was assembled
   with the NODE's parts list (`SHELL_PARTS` in lib/shellhtml.mjs), so the new part never appeared.
2. The owner could not use the change: open a menu, Settings, a dialog — only look at Home.

Hard rule kept (lib/selfpub/lane.mjs): the node never RUNS agent-written server code.

## Decision
### 1. The parts list is data
`web/shell-parts.json`: an array of `{ marker, file, why? }`, read at use time by lib/shell-parts.mjs.
The live node reads its own file; the render check and the preview read the COPY's file, so a copy that
adds a part is drawn with it. A copy is agent-written, so the file is validated as plain data before use:
- only the keys `marker`, `file`, `why`; at most `MAX_SHELL_PARTS` entries, `MAX_PARTS_BYTES` bytes;
- `file` is ONE name under web/: `^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.(js|css|html)$` (no slash, no `..`,
  no leading dot); `marker` is `/* PA_NAME */` or `<!--PA_NAME-->`; no duplicates;
- the part's real path must sit in web/ (a symlink out is refused);
- anything else throws, and the page says why (a 500 with the reason), never an empty or partial list.
A tree without the file (cut before it existed: origin/main until this merged, the render check's Before)
uses `lib/shell-parts-legacy.json`, the last in-code list, frozen. Not this node's list: that one names parts
(`PA_SELFPUB_TRY_JS`) such a tree has no marker for, so its shell would not assemble.

### 2. One page answer, two users
lib/selfpub/preview-page.mjs answers every request for a copy's page: `/` = the copy's shell assembled by
this node's trusted builder, `/web/*` = the copy's web/ files (never outside), `/api/*` = the fixed fake
owner (`FAKE_API`), any method. The render check (headless Chromium, in-memory routing) and the owner's
preview call the same function (R3). First-use tips are hidden in both: the fake owner has no 'seen' list,
so the shell's tips would cover what the change draws.

### 3. The preview's trust model
The copy's browser code really runs — in the OWNER's browser, next to the owner's session. So it is walled:
- **Key.** `POST /api/selfpub/<id>/try` (lib/selfpub/routes.mjs, owner only: 403 for a member, guest, demo
  or a PIN account's API key) issues a random 192-bit token, in memory, for `selfpub_try_minutes` (config,
  read at use time, default 30), at most `MAX_TRY_TOKENS` at once. Only while the change waits to publish
  (`ready` / `unverified`) and is the branch the checkout is on. The token opens only
  `/selfpub-try/<token>/…`, which answers only the copy's page and the fake API. A finished, discarded or
  publishing change drops the token (404). The session token is never in the URL or the answer.
- **Opaque origin.** The shell's overlay frame is `sandbox="allow-scripts"` with NO `allow-same-origin`, and
  the server repeats it as a CSP `sandbox allow-scripts` (a direct open is walled too). The page has an
  opaque origin: the owner's localStorage (where the session token lives), cookies, IndexedDB and caches
  are not its own; `parent` is cross-origin. No popups, no top navigation, no forms.
- **Network.** The page's CSP: `default-src 'none'`, `connect-src <host>/selfpub-try/<token>/page/api/` and
  nothing else (no `'self'`, no wildcard): the real `/api/*` — with or without credentials — other hosts
  and WebSockets are refused by the browser, whatever the code does. `frame-src 'none'`, `worker-src 'none'`.
  `<host>` is the request's Host header, checked against a strict host[:port] pattern. Every source carries
  its scheme (`http://` and `https://`): in an opaque-origin document WebKit matches a scheme-less source
  against nothing, so on iPhone/iPad Safari the inner page never loaded (found by the WebKit e2e run).
- **Navigation.** A sandboxed frame can still navigate ITSELF. So the overlay frame holds a script-free
  wrapper (`/selfpub-try/<token>/`) whose CSP `frame-src` allows only `<host>/selfpub-try/<token>/page/`;
  the inner page is a second `sandbox="allow-scripts"` frame. Navigating to another host or a real node
  page is refused by the wrapper's policy (the e2e test sees the browser's refusal and no request leave).
- **Frozen bytes.** The tap copies the copy's web/ (what git would publish: tracked + new, not ignored,
  regular files, at most `selfpub_try_snapshot_mb`, default 32) into `<selfpub_root>/try/snap-*`, hashing
  the checkout before AND after (`treeHash` = the change's `verifiedHash`, else 409). Every answer under the
  token comes from that copy, so a follow-up turn writing the same checkout, or a git-ignored file under
  web/, never reaches an open preview. The copy goes with its token; the first tap after a restart clears
  the folder.
- **Session-bound.** The token remembers the owner session that asked; each request checks that session is
  still signed in and still the owner. Sign-out, a removed session or a role change ends the preview.
- **Messages.** The shell's message listeners act only on the app frame `#fr` (checked by `e.source`); the
  preview frame is not one, so a postMessage from it is ignored — save the one close request on Escape (§4),
  checked against the preview frame's own windows, which can only close the preview. The offline probe's answer must come from
  the probe frame itself (web/sw-client.js), and the tips `prefs` re-read only from the parent
  (web/tips.inline.html).
- **Convenience, not the wall.** A trusted preamble (first in the page) gives the opaque page in-memory
  storage with `pa_session=preview`, removes service workers / CacheStorage / IndexedDB (they throw there)
  and points `/api/…` fetches at the fake. The page can undo all of it; the CSP and the sandbox still hold.

### 4. The UI
Under the reply (web/selfpub.js): ONE control, 试用 · Try it (one side per PALang), owner only, with a one-line
first-use tip beside it. It opens the preview straight away (web/selfpub-try.js, a shell part): a full-screen
overlay with a banner 预览 — 示例数据，服务器改动不显示；不要在这里输入密码 · Preview — sample data; server changes not
shown. Never type a password here, a 44 px ✕ (and Escape), and in the banner 发布 · Publish and 详情 · Details;
the frame fills the rest. While it is open the page behind is inert (no shell tip over it, focus stays in).
Details closes the preview and opens the sheet: checks, files, the diff, the before/after shots, Discard, and
试用 · Try it again. A second Try it for a preview already open, or a tap while its link is being made, never
reloads it (one request; nightly review 2026-11-28).

**Escape inside the frame.** A key pressed in the preview never reaches the overlay, so the trusted preamble
posts `{type: TRY_CLOSE_MSG}` to the top window on Escape (unless a dialog of the page is open, which Escape
closes first). The shell acts only on a message whose source is the preview frame's window or the page inside
it (`frame.contentWindow[0]`: a cross-origin window's frames are readable), and all it does is close the
preview. The message name is handed to the shell by the try route (`closeMsg`), one spelling (R3).

### 5. Try first, then Publish (owner 2026-11-28)
"There shouldn't be a Publish button at all in the first place. It should be Try it first, and if Try it
works, then Publish." So:
- the reply carries 试用 · Try it, never Publish; Publish appears in the preview's banner, and in Details once
  this tree was tried;
- **server-side**: `POST /api/selfpub/<id>/publish` answers 409 `TRY_FIRST` (先试用这个改动，试过才能发布 ·
  Try this change first: Publish comes after Try it) unless the preview PAGE of this change, at its CURRENT
  `verifiedHash`, reached this owner's browser (lib/selfpub/try.mjs: `handleTryPage` calls `markTried` when it
  serves the page itself, not when the link is issued; `wasTried`, at most `MAX_TRIED`, in memory). The banner's
  Publish is enabled once the frame has loaded. The check runs inside `startSelf` on the record read UNDER the
  lane lock (the route passes it as `gate`), so an Update that finishes while Publish reads its body cannot slip an
  untried tree through; a checkout on another branch answers SNAPSHOT_CHANGED first. It is refused before anything
  is recorded or sent. A tree changed after Try it (a follow-up turn, an Update) needs Try it again. The record
  outlives the 30-minute token: what counts is that these bytes were opened. A refused Publish offers Try it (or
  Update) in the same sheet;
- **Try it whatever the checks say** (owner 2026-11-28, v5.40.0 skins redo): the row under the reply is derived from
  the change AS IT IS NOW (`GET /api/selfpub/<id>` → `try`, lib/selfpub/routes.mjs `tryOffer`), not from the ready flag
  stored with the message: any waiting change with a web/ side on the current shell offers Try it, even unverified
  (CI pending, a claims mismatch, pixel-identical shots): trying is how the owner checks it. Publish stays gated
  (`NOT_READY`, `TRY_FIRST`); the banner lists what still stands, one line each (lib/selfpub/verify.mjs
  `outstandingIssues`). An old-shell change's row offers 更新 · Update. Only a real failure (tests that ran and
  failed, a broken render) is headlined 未通过检查 · Checks failed; a reply that names a file only to say it was NOT
  changed ("没碰 `lib/shellhtml.mjs`") is no claim (lib/selfpub/lane.mjs `negatedMention`) — only a negation bound to
  that path counts (a not-verb right before it, "unchanged"/"没改" right after, or a list continuing it); 未读数 or
  "no tests ran" elsewhere in the sentence excuses nothing. Try it is offered only for the tree its checks saw (the
  try route refuses any other), and a git failure there leaves the status GET answering;
- **old shell, server-side too**: a change built on the old shell (ADR 0050 `builtOnOldShell`) is refused by the try
  route and by Publish with 409 `OLD_SHELL` (这个改动基于旧版本，更新后才能试用和发布 · Built on an older version:
  Update it before Try it or Publish), not only hidden in the UI;
- a change built on an older base (ADR 0050) gets the Update step first: old shell = Update only (Try it would
  show nothing new); behind = Update, with Try it beside it. A clean Update goes straight on into the preview;
- a **server-only** change (nothing under web/, lib/selfpub/checkout.mjs `touchesWeb`) has nothing to try: the
  try route answers 409 `SERVER_ONLY` (这个改动只有服务器部分，无法预览 · server-only change, can't preview), the
  preview answer carries the same line, and Details shows it with Publish, which the server allows;
- no GitHub token: Try it shows the existing token steps (the preview answer needs the token first);
- a typed 发布 / publish opens Try it, as the button does.

## Consequences
- What the owner tries is what Publish would ship for the browser side; server changes (lib/, web.mjs) are
  not run — the banner says so.
- Sample data only: an app tile opens nothing (frame-src 'none'), Settings shows the fake owner (role
  shown as member: the fake profile has no role), saves go to the fake and change nothing.
- The token is in the frame's URL: the page's own code can read it, and it opens only this same preview.
- Tested by test/shell-parts.test.mjs, test/selfpub-try.test.mjs (routes, CSP, fake API, tokens),
  test/selfpub-tryfirst.test.mjs (§5 on the real routes: TRY_FIRST, a changed tree, SERVER_ONLY, the Escape
  message), test/selfpub-render.test.mjs (a new part's band is in After; Before draws, from the legacy list too),
  test/selfpub-try-e2e.test.mjs (the owner's flow: Try it, not Publish, under the reply; the preview with
  Publish + Details; no reload on a second tap; Escape inside the frame; the wall probed from inside the page;
  a member sees nothing; 390/820/1280/1920), test/selfpub-chat-e2e.test.mjs (Try it → Publish in the preview →
  PR on a fake GitHub) and test/selfpub-stale-e2e.test.mjs (the Update step first), run in Chromium AND WebKit
  (`PA_E2E_ENGINE=webkit`).

## GPT review round 1 (2026-11-27) — adopted
- Every answer under the token carries the page CSP (an SVG or an HTML file of web/ is a document too), and
  a request the browser marks `Sec-Fetch-Dest: document` (a top-level open, outside the wrapper's
  navigation fence) is refused 403.
- A copy's entry points must be plain: web/ not a link, web/index.html and web/shell-parts.json plain files;
  the parts file is sized before it is read. Parts were already checked to resolve inside web/.
- The preview is pinned to the bytes the checks saw: the token is tied to the change record's time (round 2:
  every answer comes from a frozen copy, see §3). `selfpub_try_minutes` is capped at a day. IPv6 Host headers get a 400 (not in CSP's grammar).
- A parts-only change (web/shell-parts.json) now gets the render check.
- The UI opens nothing when the sheet closed while the link was being made.
- Rejected as out of scope here, kept as limits below: WebRTC / DNS-prefetch egress, Escape from inside the
  frame. (Sender checks and the broken Before shot were fixed in round 2; Escape from inside the frame on 2026-11-28, §4.)

## R13 + GPT review round 2 (2026-11-27)
Adopted: the frozen copy and the session binding above (GPT high, R13); the WebKit run, which found the
scheme-less CSP sources broke the preview on iPhone/iPad; the legacy parts list and a Before that must draw
(a Before that does not is a failed check, R14); the skin part's band asserted in After; the probe/prefs
sender checks; a slow Try answer opens nothing unless its button is still in THIS change's sheet; the banner
warns against typing a password; PENDING in lib/selfpub/state.mjs (R3); the Try it tip beside its button (a
tall `.cmenu-pop` is a sheet, not a bar: web/tips.inline.html `BAR_MAX_FRAC`).
Rejected: `frame-ancestors` on the page. Its parent is the opaque wrapper, which matches no source (with
`'self'` the page never loaded); making the wrapper same-origin would weaken the outer wall. Framing the
page from another site needs the token URL, whose holder can already fetch every byte of it.

## Known limits
- Tokens live in memory: a node restart ends every open preview (it shows 预览已过期 · expired).
- CSP does not cover WebRTC or DNS prefetch. The preamble deletes the WebRTC constructors (best effort: a page
  could find them in another realm), and `<link rel=dns-prefetch>` can leak bits through DNS. What could
  leave: the sample data, the copy's own code (bound for a public repo), this preview's token — and whatever
  the owner TYPES into the page. The page is the agent's code and fills the screen, so it can draw a fake
  sign-in or "GitHub token" prompt; the banner says never to type a password there. Never the owner's
  session or real data, which the page cannot read.
- Behind a proxy that rewrites Host, the CSP host would not match and the preview would not load (Caddy keeps Host).
- Tries are remembered in memory: after a restart the owner opens Try it again before Publish (docs/TODO.md).
- The snapshot check cannot see an edit undone byte for byte between the two hashes (no turn runs while a
  change waits, so only a follow-up racing the tap could).

## Amendment 2026-11-29 — one exemption: the nightly review's own fix

Try first exists so the OWNER sees what they publish. The nightly review now fixes and publishes on its own (ADR
0046 amendment 2026-11-29: no chat, no tap), so there is no owner to try it. `publishGate` (lib/selfpub/routes.mjs)
skips TRY_FIRST for a change whose record carries `startedBy: "nightly-review"` and for nothing else:
- the flag is written only by the core lane (lib/selfpub/lane.mjs), under its lock, on the record of a turn the job
  ran (`startedBy` passed by lib/nightly-review/wire.mjs; any other value throws); no route copies a request body into
  a change record, so a browser cannot set it (test: a Publish body carrying `startedBy` still gets TRY_FIRST, and the
  record stays unflagged). fix.mjs only checks it. (R13 2026-11-29: flagging after the turn, in fix.mjs, could be
  raced by an owner change made between two of the job's tries.)
- the job's change and the owner's never build on each other, though both run as the owner: while the job holds its
  change, an owner's 改 superelf is refused ("the nightly review is fixing superelf right now: try again in a few
  minutes"); a job turn on an owner's open change is CHANGE_OPEN, never a follow-up;
- the rest of the gate still applies to the job's change: the checkout on its branch (SNAPSHOT_CHANGED), today's
  shell (OLD_SHELL), the preview hash, NOT_READY, the privacy scan, green CI.
Tested both ways in test/nightly-review-autofix.test.mjs and over HTTP in test/nightly-review-e2e.test.mjs.
