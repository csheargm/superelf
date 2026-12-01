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
  (Superseded 2026-11-30 below: both nodes now share one VM, so the channel is host-local.)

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

## Amendment 2026-11-30: activity timeline · 动态
The owner asked to see who signed in, when, from where, and what they did (which apps, when), to learn
which apps are useful and improve them. The counts alone could not answer that.
- Recorded, per event, in `<root>/demo-activity/YYYY-MM-DD.jsonl` (append-only, one JSON line): time,
  random visitor id, kind (visit, signin, open, ai, build, edit, waitlist, share, delete), app slug; on a
  visit or sign-in also an approximate place from Cloudflare's own headers (country; region and city only
  when the zone adds visitor location headers) and a coarse device (phone / tablet / desktop + browser
  family). Name and email come from `demo-users.json` at read time, never copied into the events.
- Never recorded: message text, prompts, search queries, the IP address (still only a salted hash in the
  quota file), the full user agent.
- Purpose: product analytics only, read by the demo admin. Disclosure is the way ordinary online services
  do it: the sign-in popover's existing privacy line now says what is recorded and why. No banner and no
  new popup; a guest who never signs in is recorded the same way, by random id, with no name or email.
- Bounded: `demo.activity.per_day` / `per_person_per_day` (read at use time), `usage_retention_days`.
  The owner's test requests are excluded. Delete my account removes all of that person's events and
  leaves one `delete` row under a NEW random id (never theirs: a later sign-in with the same account
  would otherwise put their name back on it), so a vanished person is explained without keeping who.
- Not undone by a delete: a daily report email already sent, and the encrypted nightly backups (kept as
  long as the backup rotation keeps them; they already held the email before this change). Yesterday's
  events are kept at least until the daily report has read them, even with `usage_retention_days: 1`.
- Consequence: the demo holds an approximate location and device per visit for up to the retention
  window. City needs the Cloudflare managed transform (docs/demo-node.md owner to-do).

## Amendment 2026-11-30: on the owner's private node · 私有节点上的演示管理
The owner asked to see the demo admin from their own node, where they are already the admin, instead
of a second account on a second page. Both nodes now run on the same VM, which removes the reason above.
- ONE component: lib/demo-admin-ui.mjs builds the same page twice, `ADMIN_UI` (the demo's Supabase gate,
  unchanged) and `NODE_ADMIN_UI` (the private shell's own session: the row shows only when `ROLE` is owner
  and `/api/demo/admin/me` answers 200). No copy of the page.
- Data path: the demo serves its admin routes on a Unix socket (`SUPERELF_ADMIN_PEER_SOCK`) in a 1 MB tmpfs
  Docker volume, `superelf-admin-peer` (uid 10001, 0700; ops/demo/admin-peer.sh), that only the two containers
  mount, the private node read-only. A tmpfs, not a host folder, so a compromised demo cannot fill the host disk. No Docker network, no
  published port, nothing through Cloudflare: the data stays on the VM. A socket, not a shared network, so
  the public demo can never open a connection to the private node (the link is one-way by construction).
  The public port never answers the peer token: only the socket's own server calls that handler.
- Auth: a random token, `demo.admin_peer_token` on the demo and `demo_admin.token` (+ `socket`) on the private
  node, at least 32 chars, compared in constant time over SHA-256 digests, both read at use time. On the
  private node only an owner session passes; members, guests and no session get 404. No or a bad
  `demo_admin`: 404 everywhere, the row never shows (fail closed). Removing it takes effect on the next reload.
- Read-only except 清零 · Reset (audited on the demo as `demo-admin-reset` by `owner-node`, and on the
  private node with the owner's id). 下架 · Take down stays on the demo's own page.
- A down demo, or a token it refuses, shows a bilingual line in the page instead of an empty one.
- The demo's own admin page is unchanged.

