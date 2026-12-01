# ADR 0052 — Owner usage counter · 使用记录

Status: accepted (owner request 2026-11-30, "go ahead, build the usage counter")

## Context
superelf exists to improve the owner's health and longevity (PLAN.md, "目标与分数"). One of its scores is the
burden it puts on the owner: minutes in superelf per day, lower is better. To judge whether a change helps we
must know how the owner actually uses it. Only the demo recorded activity (lib/demo-usage.mjs,
lib/demo-activity.mjs); the private node recorded nothing.

## Decision
- **Counts only**, per day of the node's local time: per app — opens, seconds in the foreground, chat turns; and
  for home — visits, seconds, chat turns. Never message text, a URL, a verse or a note. A test pins that a usage
  file holds only the known keys, app names and numbers.
- **Storage**: `<owner workspace>/usage/YYYY-MM-DD.json`, written atomically. The day-file mechanism (atomic
  write, three-state read, prune, strict read) moved out of lib/demo-usage.mjs into lib/day-rollup.mjs, which both
  counters now use (R3); the demo keeps UTC days, the owner gets local days. Kept 90 days (USAGE_KEEP_DAYS).
- **Shell side** (web/usage.js, PAUsage): the app in front, or home, is reported on open and on return; seconds
  while the page is visible are reported on hide, pagehide and every 5 minutes, with fetch keepalive (sendBeacon
  cannot carry the bearer token). Hooks: appHistoryOpened / appHistoryLeft (web/app-frame.js) and boot.
- **Server** (lib/usage-routes.mjs): `POST /api/usage` and `GET /api/admin/usage`. Owner only and never on the demo;
  anyone else 403 and nothing counted. Reports are capped at 512 bytes, 60 a minute per account, name a real app
  (own or family shelf) or home, and add at most 4 hours each. Chat turns are counted where `/api/chat` is read.
- **Walls**: `GET /api/data/usage/…` (the broker's read path, any letter case) is refused, so an app cannot read
  the files; app agent lanes are already confined to their app folder (lib/agent-origin.mjs).
- **Reading it**: no new button or screen. A compact 我的使用 · My usage block sits on top of the owner's
  Settings → Activity log: minutes for the last 7 days, 7- and 30-day averages and chat turns, top apps by minutes,
  and the privacy line "只记录次数和时长，不记录内容，90 天后删除 · Counts and minutes only, no content; deleted after 90 days."

## Consequences
- Time in a family member's app (not on the shelf) is refused as an unknown app and not counted.
- A tab killed without pagehide loses at most the last 5 minutes. Seconds after midnight land in the new day.
- Opens and home visits count once a minute per app, so a reload storm is one open.
