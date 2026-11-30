# ADR 0045: Demo admin and usage counts · 演示管理与使用统计

Date: 2026-11-26. Status: accepted.

## Context
The owner asked to see who signed in to the public demo and which apps they use, to improve the apps.
The demo stored no email, no per-app activity and no history (quota counters reset daily).

## Decision
- Count, never content: per UTC day, per visitor and app slug, opens / AI calls / builds / edits, and
  visits per network short hash, in `<root>/demo-usage/YYYY-MM-DD.json`, kept `usage_retention_days`.
- Keep a signed-in visitor's sign-in email and name in `demo-users.json`, said in the sign-in popover.
- Gate on the demo itself: a verified Supabase token whose email is in `demo.admin_emails` (config,
  read at use time). Anyone else gets 404.
- Not on the private node: reading demo data from there needs a new cross-host channel and secrets.

## Consequences
- The demo now holds emails; Delete my account removes them and the visitor's usage rows.
- App opens are counted for the app's own visitor (demo apps live in each visitor's workspace); a
  reopen counts again after a minute. "AI" counts visitor turns, not model calls inside a build. An app's Ask AI has no app name (the broker does not send one), so it counts toward the visitor's AI total only. Reset names the exact salted hash; the 8-hex prefix is display only.

## Amendment 2026-11-30 — activity emails to the owner · 活动邮件

The owner asked for a daily summary of the demo and a notice when someone new signs in.
- `lib/demo-report.mjs`, run from web.mjs's existing one-minute tick (a demo node runs no other job).
  Delivery is the briefing path (lib/notify.mjs `notifyBriefingEmail`, the node's ONE AgentMail client):
  no new channel. A demo node has no accounts and so no briefing feed; the admin page is the in-app view.
- Daily: the previous UTC day from the rollup, `demo-users.json` and the waiting list. A quiet day sends
  nothing (audited): a daily "nothing happened" email trains the owner to ignore the real ones.
- New member notice: batched by time (`notice_min`), not per sign-in, so a burst is one email; the list is
  capped, the full list is in the next daily report. Switched on, it starts from "now" (no backlog).
- Settings `demo.report` read at every tick; the recipient defaults to the first `admin_emails` entry, so
  no email is in the repo. The AgentMail key is read at start (as on every node).
- To name who signed in that day, a signed-in visitor's session start now also marks them in that day's
  rollup (`users[id]` with no app counts); the admin page's trend "people" counts them too.
- A member first seen through the owner's `x-superelf-test` check is stored with `test: true` and left out.
- Privacy: the emails carry the names and sign-in emails the admin page already shows, now also through
  the mail provider (AgentMail) to the owner's inbox. No new kind of data is collected.
