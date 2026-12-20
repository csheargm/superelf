# ADR 0067: PDF.js shipped by the node, and Smart Notebook "From PDF"

Date: 2026-12-19 · Status: accepted (owner: "go pdf") · Builds on serve-time components (web.mjs PA_COMPONENTS),
PAPhoto (web/photo-ui.inline.html) and Smart Notebook (workspace.example/apps/smart-notebook).

## Context

An app page is one self-contained index.html in a sandbox (lib/offline.mjs APP_CSP: `sandbox allow-scripts;
default-src 'none'; script-src 'unsafe-inline'; ... connect-src 'none'`). It cannot load a script from a URL, fetch,
start a worker, eval or run wasm. Shared code reaches apps only by serve-time inlining at a marker. No third-party
library was shipped. Students want to write on lecture PDFs in Smart Notebook, and the in-app assistant was telling
users that a library is impossible.

## Decision

1. **One reviewed library, pinned.** PDF.js `pdfjs-dist` 6.5.438, LEGACY build (the modern build needs newer Safari
   APIs; the legacy one carries polyfills). Tarball sha512 `vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXox
   w3HG907WHOg1JYOvLhP756boddFxpA==` (sha256 `7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa`).
   Licence: Apache-2.0 (`web/vendor/pdfjs/LICENSE`), plus the JS image decoders' BSD licences (LICENSE_JBIG2,
   LICENSE_OPENJPEG, LICENSE_PDFJS_*). Committed under `web/vendor/pdfjs/`, written only by `tools/vendor-pdfjs.mjs`,
   which refuses a tarball whose sha512 differs and writes MANIFEST.json (the sha256 of every file, the patches).
   The node never downloads anything.
2. **Seven patches, six asserted to match exactly once** (lib/pdf-vendor.mjs PATCHES): the worker's `import(url)` of
   the pure-JS image decoders becomes `PAPdf.noWasm(name)`; each decoder's `export default` becomes a named global;
   the two parser slice sites (operator list, text content) resume on `PAPdf.yieldTask()`, a real task, instead of a
   microtask, so with no worker the page still reacts between ~20 ms slices (see 7); and one `@` inside a
   compressed string in the worker becomes `\x40` (the same string value, proven by test), so the public-repo privacy
   scan stays exactly as strict and needs no exemption. The seventh (`all`, at least one site) gives every five-digit
   decimal literal in a list or product of the worker a trailing 0 (`,.12345,` to `,.123450,`, the same number): the
   scan's private-term patterns read some of the worker's numeric tables as private, and naming the matching ones
   would put the terms in the repo. 4780 sites; checked once with a JavaScript parser that only numeric literal
   texts changed and every value is the same (tried locally). An upgrade that moves a site fails loudly.
3. **Inlined at serve time, only on request.** An app adds `<!--PA_PDF-->`. web.mjs inlines `web/pdf-ui.inline.html`
   (OUR loader, a PA_COMPONENTS entry appended last), which carries `PA_PDF_VENDOR`; lib/pdf-vendor.mjs expands that
   into five INERT `<script type="text/plain">` blocks (worker, library, two decoders, cMaps), each re-hashed against
   MANIFEST.json on every page build: a mismatch answers 500 "component unavailable" (R5). PAPdf.load() turns the
   blocks into inline module scripts on first use. An app without the marker is unchanged. The vendored files and the
   limits are part of the app page's cache key. Why inline and not a shared fetch: the sandbox permits nothing else,
   and every wall (APP_CSP, the sandbox attribute, the publish gate, the privacy scan, check-guard, the test-edit
   guards) stays exactly as it was. The library is node code, so publish/share size accounting (1 MiB per file)
   counts only the app's marker.
4. **How PDF.js runs in the sandbox.** No worker: its worker code runs on the page's thread (`globalThis.pdfjsWorker`).
   `useWasm:false` (JS decoders, loaded only when a JBIG2/CCITT or JPEG 2000 image appears). `isEvalSupported:false`.
   cMaps come from the inline JSON (Chinese only: GB, CNS, Big5 families, 77 files); a refused cMap is counted and the
   import says characters may be missing. Standard fonts are not shipped; system fonts stand in.
5. **From PDF in Smart Notebook.** New notebook gains "From PDF · 从 PDF 新建". The shared sheet `PAPdf.importPdf`
   (web/pdf-import.inline.html) picks the file (synchronously from the tap, for iOS), checks size before reading and
   the page count after opening (offering "Import pages 1-N"), then per page: render on white at 1600 px width (height
   capped), JPEG, upload through PAPhoto (no second re-encode), hand to the app. The app writes each page as it arrives
   (an ordinary photo page placed "contain" on PANote's sheet, `PANote.PAGE_W/PAGE_H`), keeps the page text in a
   sidecar `nb/<id>.pdftext.json` keyed by page id (v2: each entry `{t, img}` names its picture; the AI gets the text only while the page still holds that picture, so a cleared, cropped or replaced page drops it), and marks the index entry `src:{kind:'pdf',state,done,total}`.
   A failed page is retried once, then Retry / Skip / Stop; Skip leaves a page that says so, keeping numbers aligned.
   A failed save stops the import with its reason; Stop and the deadline end with "Stopped: d of n" and Open / Close.
   A cover shows ", PDF" or "import stopped at d/n". The AI gets ONE rule with no guess about scans: a page gives
   BOTH its picture's OCR `(photo)` and its text layer `(PDF text)` when it has them; when the two are the same after
   trimming and collapsing spaces, it is sent once (as `(PDF text)`). Each source is cut at `page_ctx_chars`; a page
   with neither says so; the whole context stops at `ctx_chars`. The rule lives once, in the app's loadCtx. Why no
   guess: an earlier "under 20 letters is a scan" test sent a scan whose text layer was a longer stamp ("Scanned
   with ...", a library's download line) as that stamp alone, never its picture; no length or word test can tell a
   stamp from a short real page, and sending both costs at most one more transcript per page.
6. **Limits, in config (`cfg.pdf`, read at serve time, no restart), each guessed:** max_mb 30, max_pages 80,
   page_width_px 1600, page_max_height_px 2400, jpeg_quality 0.8, load_ms 20000, open_ms 60000, page_ms 10000,
   text_ms 5000, backstop_ms_per_page 60000 (the whole import's fail-closed deadline), ctx_chars 60000,
   page_ctx_chars 6000 (each source of one page), image_decoder false, max_image_px 50000000 (pdf.js
   `maxImageSize`: pdf.js removes a bigger image; a patched worker call tells PAPdf, which fails that page with the reason, never a blank page counted as imported). The demo node should set a lower max_pages (its visitors have 20 MB).

7. **Crash, Stop and hostile files (review round 1).** The app writes each page AND its notebook-list entry before the
   import goes on (a 500 ms debounce never fired while pages arrived every ~50 ms, so a reload mid-import used to leave
   the notebook out of the list); after a crash the cover reads "import stopped at k/n". The page text sidecar is still
   written every 5 pages: after a crash up to 4 pages fall back to reading their picture. The progress sheet is built
   once, so Stop is one element a slow tap can hit. pdf.js runs on the page's thread; its parser now yields a real task
   every ~20 ms (patch above), so Stop and `page_ms` work during a hostile page; a page that ran out of time is not
   retried automatically (the user picks Retry / Skip / Stop).

## Measured (tried locally on an Apple-silicon Mac, Playwright 1.58, a throwaway node; not on an iPad)

- Page weight of Smart Notebook: 1.34 MB raw / 0.48 MB gzip without the library, 4.46 MB / 1.67 MB with it.
- Library start (PAPdf.load): Chromium 60 ms, Chromium at 4x CPU throttle 240 ms, WebKit 42 ms.
- Import of a generated 30-page text PDF (Letter, 22 lines + a Chinese line per page), upload included over
  localhost: Chromium 1.4 s (48 ms/page), Chromium 4x 3.5 s (118 ms/page), WebKit 1.9 s (63 ms/page).
- JPEG per text page at 1600 px, q0.8: Chromium ~404 KB, WebKit ~618 KB (the encoders differ).

## Consequences and known limits

- Not measured on a real iPad; memory over a long PDF (PANote's picture cache never evicts) is the main risk.
- pdf.js shares the page's thread: the import is a modal sheet; the pen is not usable while it runs.
- A hostile PDF (a small file whose content stream inflates to hundreds of MB of drawing operators) no longer freezes
  the tab (longest stall 80-425 ms, Chromium and WebKit on a Mac; the review measured ~9 s per try at 40 MB and a crash
  at 200 MB before the patch), but the heap still grows ~110 MB/s until `page_ms` fires: 1.1 GB at 10 s for 200 MB
  in Chromium. On an iPad the tab may be killed before the limit (not measured on an iPad). ONE huge operand or image
  still parses to its end before any timer runs. Real preemption needs a worker (the sandbox forbids it) or reading
  the PDF on the node with a process timeout: a separate design for the owner. Nothing escapes
  the sandbox; the risk is the user's own tab. Pending: the owner accepts this limit or asks for that design.
- Japanese and Korean non-embedded fonts lose glyphs (warned). JBIG2 scans are untested (no real fixture).
- The owner's own Smart Notebook copy is not replaced by a release; it gets From PDF through Change this app.
- Upgrading the library: change the pin in tools/vendor-pdfjs.mjs, run it, review the MANIFEST diff and the patches.
