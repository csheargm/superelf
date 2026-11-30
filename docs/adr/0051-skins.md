# ADR 0051 — Skins · 外观皮肤

Status: accepted (owner request 2026-11-28, chats "Add a few skin options…" / "redo the skins change")

## Context
The owner asked for a few UI styles "for kids, teenagers, young adults and professionals, to make superelf fun",
and wanted to see them before they went live. The self-change that drafted it on the node was never rendered or
run (its lane cannot), and it painted the app frame through contentDocument, which a sandboxed app never exposes.

## Decision
- Five skins: 清透 Classic (today's look, the default), 童趣 Kids, 少年 Teen, 青春 Young, 商务 Pro.
- A skin is one attribute, `<html data-skin>`. The palettes are `:root[data-skin=…]` blocks in web/theme-tokens.css,
  the ONE palette file the shell and every app page already carry, so every page that names the tokens follows
  with no per-app fork. Classic = no attribute. Light skins pin `color-scheme:light` (the user picked them; a dark OS
  does not flip them); Teen is dark; only Pro has a dark twin. Contrast is measured in test/skin.test.mjs.
- web/skin-home.css re-colours what the tokens cannot reach (home-v2.css's hard-coded tile and send gradients).
- web/skins.js (PASkin) is the picker: a row of five buttons in Settings → Your profile, applied at once (not part of
  Save), with a first-use tip beside it. Kept on THIS device (localStorage pa_skin): a child's iPad and a parent's
  phone may differ. An app page gets it in {pa:'prefs', skin} (web/index.html sendAppPrefs); web.mjs
  PA_PREFS_SNIPPET sets the attribute, from the shell window only, and only for a plain lowercase id.
- No separate preview page: the picker itself is the preview (one tap to try, Classic to go back).

## Consequences
An app's own hard-coded colours do not follow; an app page shows Classic for a moment before the shell's first
prefs post. Both are in docs/TODO.md.
