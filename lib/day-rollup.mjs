// One JSON rollup per day · 每日汇总文件 — the ONE mechanism behind the demo's usage statistics
// (lib/demo-usage.mjs, UTC days) and the owner's usage counter (lib/owner-usage.mjs, the node's local
// days, docs/adr/0052). Split out so neither copies the other (R3): <dir>/YYYY-MM-DD.json, written
// atomically (lib/atomicwrite.mjs), older days pruned on the first write of each day
// and by sweep() (start-up and a daily timer), so an idle node keeps nothing past its days either.
//
// Three-state reads (lib/readjson.mjs): an absent day is empty; a damaged day is NEVER overwritten by a
// write (a passing read error must not wipe the day) and THROWS from dayStrict, so a report never shows
// it as a quiet day. Every write is best effort: statistics must never block or fail a request, so a
// failure goes to `fail` (the caller's audit) and the caller carries on.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonFile } from './atomicwrite.mjs';
import { readJsonState, FILE_OK, FILE_ABSENT } from './readjson.mjs';

export const DAY_MS = 86_400_000;
export const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const DAY_LITTER_RE = /^(\d{4}-\d{2}-\d{2})\.json(?:\.\d+\.\d+\.tmp)?$/;   // a day file, or the tmp an interrupted atomic write left
const pad = (n) => String(n).padStart(2, '0');
export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
export const localDay = (now) => { const d = new Date(now); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// A clock names a day and the day `i` days before it. LOCAL steps by calendar date (noon), so a
// daylight-saving change never skips or repeats a day.
export const UTC_CLOCK = Object.freeze({ day: utcDay, back: (now, i) => utcDay(now - i * DAY_MS) });
export const LOCAL_CLOCK = Object.freeze({
  day: localDay,
  back: (now, i) => { const d = new Date(now); return localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, 12)); },
});

// d: { dir, clock, keepDays: () => n (today included), isDay(v), emptyDay(), fail(e) }.
export function makeDayRollup({ dir, clock, keepDays, isDay, emptyDay, fail }) {
  let pruned = '';
  const fileOf = (day) => path.join(dir, `${day}.json`);
  function readDay(day) {
    const r = readJsonState(fileOf(day));
    return r.state === FILE_OK && isDay(r.value) ? r.value : emptyDay();   // a damaged day reads as empty; dayStrict says so
  }
  // Keeps today and the keepDays() - 1 days before it. Marked done only after a full sweep.
  function prune(now) {
    const day = clock.day(now);
    if (pruned === day) return;
    const cut = clock.back(now, keepDays() - 1);
    for (const f of fs.readdirSync(dir)) { const m = DAY_LITTER_RE.exec(f); if (m && m[1] < cut) fs.rmSync(path.join(dir, f), { force: true }); }
    pruned = day;
  }
  // fn(rollup) changes today's rollup in place; it is then written whole.
  function change(fn, now) {
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { fail(e); return; /* counts only: the request goes on */ }
    try { prune(now); } catch (e) { fail(e); /* old days stay until a later sweep; today's count still goes in */ }
    try {
      const day = clock.day(now), r = readJsonState(fileOf(day));
      if (r.state !== FILE_ABSENT && !(r.state === FILE_OK && isDay(r.value))) throw new Error(`${day}: ${r.error || 'damaged rollup'}; not overwritten`);
      const v = r.state === FILE_OK ? r.value : emptyDay();
      fn(v);
      writeJsonFile(fileOf(day), v);
    } catch (e) { fail(e); /* counts only: the request goes on */ }
  }
  // The last `n` days, oldest first: [{ day, ...rollup }].
  function days(n, now = Date.now()) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) { const day = clock.back(now, i); out.push({ day, ...readDay(day) }); }
    return out;
  }
  // Prune with no write (start-up and a timer): an idle node still drops old days. No folder = nothing kept.
  function sweep(now = Date.now()) {
    try { if (fs.existsSync(dir)) prune(now); } catch (e) { fail(e); /* old days stay until the next sweep */ }
  }
  // One day: absent = empty, but a damaged or unreadable day THROWS (never reported as a quiet day).
  function dayStrict(day, what = 'usage') {
    const r = readJsonState(fileOf(day));
    if (r.state === FILE_ABSENT) return emptyDay();
    if (r.state === FILE_OK && isDay(r.value)) return r.value;
    throw new Error(`${what} ${day}: ${r.error || 'damaged rollup'}`);
  }
  return { fileOf, readDay, change, days, dayStrict, sweep };
}
