// 夜间代码审查的设置 · Nightly review settings (docs/adr/0046). Read at EVERY use (no restart):
// config.json `nightly_review` wins; when it is absent, the SUPERELF_NIGHTLY_REVIEW env var (JSON, set by a
// private node's compose file) is the fallback; with neither, the job is off. Invalid settings throw, and
// the job's run reports that (never a silent default).
import path from 'node:path';
import { TIME_RE } from '../schedule.mjs';

export const ENV_KEY = 'SUPERELF_NIGHTLY_REVIEW';
export const DEFAULT_DIR = '/data/nightly-review';
export const DEFAULTS = Object.freeze({
  enabled: false, time: '02:30', dir: DEFAULT_DIR, codex_cmd: 'codex',
  // the whole run, fixes included: one backstop (fail closed). 60 is guessed, not measured: the scheduler tick waits for this
  // run (reminders and other jobs queue behind it), and an hour fits a review plus one round of parallel fixes and a CI wait.
  deadline_min: 60,
  call_min: 20,            // one Codex or verify call
  chunk_kb: 150,           // one Codex call reviews at most this much diff
  max_verify: 20,          // findings verified per project; the rest are listed as unverified
  window_h: 24,            // the first run (no last-reviewed commit) reviews this many hours back
  fix_retries: 2,          // superelf fix: redos after failed checks, the failure fed back (0 = one try only)
  ci_retries: 1,           // superelf fix: follow-ups after a red GitHub CI (0 = report it)
  publish_wait_min: 30,    // superelf fix: how long the run waits for CI + merge + release before saying "in CI"
  // docs/adr/0062: each finding is its own change. Both guessed (not measured): 8 briefings 2026-12-09..16 held
  // 37 findings (about 5 a night); one finding = up to 1 + fix_retries agent turns plus one CI wait.
  fix_max: 5,              // superelf fix: findings tried per night; the rest are handed to the dev session (0 = none tried)
  // docs/adr/0063: findings tried at once, each a model session in its own checkout. Guessed, not measured: 3 matches the
  // node's agent queue (max_concurrent, default 3), which every session waits in anyway; each checkout is a clone (~disk).
  fix_parallel: 3,         // superelf fix: tries at the same time (1 = one after another)
});
export const FIX_MODES = ['selfpub', 'none'];
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

const bad = (m) => { throw new Error(`nightly_review: ${m}`); };
// https for real repos; an absolute local path only for a throwaway test remote. Never ext::, ssh, file:: tricks.
export const urlOk = (u) => typeof u === 'string' && !u.includes('..') && !u.startsWith('-') && !u.includes('::')
  && (/^https:\/\/[A-Za-z0-9.-]+\/[\w./-]+$/.test(u) || (path.isAbsolute(u) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)));

function repoOf(r, i) {
  if (!r || typeof r !== 'object') bad(`repos[${i}]: not an object`);
  if (typeof r.name !== 'string' || !NAME_RE.test(r.name)) bad(`repos[${i}].name: letters, digits, space . _ - (max 40)`);
  if (!urlOk(r.url)) bad(`repos[${i}].url: an https URL`);
  const branch = r.branch === undefined ? 'main' : r.branch;
  if (!BRANCH_RE.test(String(branch)) || String(branch).includes('..')) bad(`repos[${i}].branch: not a branch name`);
  const fix = r.fix === undefined ? 'none' : r.fix;
  if (!FIX_MODES.includes(fix)) bad(`repos[${i}].fix: one of ${FIX_MODES.join(', ')}`);
  return { name: r.name, url: r.url, branch, fix };
}

function rawSetting(cfg, env) {
  if (cfg && cfg.nightly_review !== undefined) return cfg.nightly_review;
  const s = env && env[ENV_KEY];
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return bad(`${ENV_KEY} is not JSON: ${e.message}`); }
}

const posNum = (v, k) => (Number.isFinite(v) && v > 0 ? v : bad(`${k}: a positive number`));
const MAX_RETRIES = 5;   // each retry is a full agent turn + checks: a typo never turns into a night of retries
const countOf = (v, k) => (Number.isInteger(v) && v >= 0 && v <= MAX_RETRIES ? v : bad(`${k}: a whole number 0–${MAX_RETRIES}`));
const MAX_FIXES = 20;   // guessed: a typo (500) never turns into a night of agent turns; deadline_min caps it anyway
const MAX_PARALLEL = 5;   // guessed: a typo (50) never starts 50 model sessions and 50 clones at once

export function nightlySetting(cfg, env = process.env) {
  const raw = rawSetting(cfg, env);
  if (raw === null) return { ...DEFAULTS, repos: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) bad('not an object');
  const s = { ...DEFAULTS, repos: [], ...raw };
  if (typeof s.enabled !== 'boolean') bad('enabled: true or false');
  if (typeof s.time !== 'string' || !TIME_RE.test(s.time)) bad(`time: not HH:MM: ${JSON.stringify(s.time)}`);
  if (typeof s.dir !== 'string' || !path.isAbsolute(s.dir)) bad('dir: an absolute path');
  if (typeof s.codex_cmd !== 'string' || !s.codex_cmd) bad('codex_cmd: a command');
  for (const k of ['deadline_min', 'call_min', 'chunk_kb', 'max_verify', 'window_h', 'publish_wait_min']) posNum(s[k], k);
  for (const k of ['fix_retries', 'ci_retries']) countOf(s[k], k);
  if (!Number.isInteger(s.fix_max) || s.fix_max < 0 || s.fix_max > MAX_FIXES) bad(`fix_max: a whole number 0–${MAX_FIXES}`);
  if (!Number.isInteger(s.fix_parallel) || s.fix_parallel < 1 || s.fix_parallel > MAX_PARALLEL) bad(`fix_parallel: a whole number 1–${MAX_PARALLEL}`);
  if (!Array.isArray(s.repos)) bad('repos: a list');
  const repos = s.repos.map(repoOf);
  if (new Set(repos.map((r) => r.name)).size !== repos.length) bad('repos: two repos share a name');
  // The checkout folder is repos/<slugOf(name)>: two names with one slug would share a clone and its history.
  if (new Set(repos.map((r) => slugOf(r.name))).size !== repos.length) bad('repos: two repo names map to the same folder (letters/digits only differ by case or punctuation)');
  return { ...s, repos };
}

// The folder a repo's read-only clone lives in, under the job's dir: from its name, never its URL.
export const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
