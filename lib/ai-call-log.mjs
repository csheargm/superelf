// AI call log · AI 调用日志 — ONE line per model call, so "which model served this?" is read, not guessed.
//
// Before this file the node recorded no provider/model per call (owner question 2026-12-13, after
// the model review swapped lanes unattended). Each line is JSON:
//   { t: ISO time, feature, provider, model, outcome: 'ok'|'fallback'|'error', ms }
// NEVER a prompt, a reply, a user id or any other content: the log is node metadata only.
//
// The feature comes from an AsyncLocalStorage context set where a request or job starts
// (withAiFeature), so the call sites (streamOllama, runClaude, runCodex) need no new argument.
// A fallback call (an app turn that a fast lane left blank, retried on Claude) runs inside
// withAiFeature(..., { fallback: true }) and is logged as outcome 'fallback'.
//
// Rotation: when the file passes maxBytes it is renamed to <file>.1 (the previous .1 is replaced),
// so the log never holds more than about 2 x maxBytes on disk.
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

export const AI_CALL_LOG_FILENAME = 'ai-calls.log';
// 1 MB: a line is ~130 bytes, so ~8,000 calls per file and ~16,000 kept; the 7-day summary of a
// busy week (guessed, not measured: a few hundred calls a day) fits well inside. Chosen, not measured.
export const AI_CALL_LOG_MAX_BYTES = 1024 * 1024;
export const SUMMARY_DAYS = 7;
import { DAY_MS } from './schedule.mjs';
const OUTCOMES = new Set(['ok', 'fallback', 'error']);

const ctx = new AsyncLocalStorage();

// Run fn with `feature` as the current AI feature; an inner call overrides an outer one.
export function withAiFeature(feature, fn, { fallback = false } = {}) {
  return ctx.run({ feature: String(feature || 'other'), fallback: !!fallback }, fn);
}
// Set the feature for the rest of the current async flow (a chat turn that turns out to be an app's,
// or its fallback retry). Only inside a context withAiFeature opened, so it never leaks between requests.
export function markAiFeature(feature, { fallback = false } = {}) {
  if (ctx.getStore()) ctx.enterWith({ feature: String(feature || 'other'), fallback: !!fallback });
}
export function currentAiFeature() { return ctx.getStore() || { feature: 'other', fallback: false }; }

// The feature an HTTP path belongs to. Chat refines itself to 'app' for an app's turn (web.mjs chat).
export function featureForPath(p, demo = false) {
  if (demo) return 'demo';
  if (p === '/api/chat') return 'chat';
  if (p.startsWith('/api/ask')) return 'ask';
  if (p.startsWith('/api/jobs')) return 'job';
  if (p.startsWith('/api/health') || p.startsWith('/api/meals')) return 'health';
  return 'other';
}

// The feature a scheduled or Run-now job's calls count under.
export function featureForJob(name) {
  if (name === 'health-brief') return 'health';
  return `job:${String(name || 'unknown').slice(0, 40)}`;
}

const clean = (v, n = 80) => String(v == null ? '-' : v).replace(/[^\w.:\-/@]/g, '_').slice(0, n);

export function createAiCallLog({ file, maxBytes = AI_CALL_LOG_MAX_BYTES, now = () => new Date(), onError = () => {} }) {
  function rotateIfFull() {
    let size = 0;
    try { size = fs.statSync(file).size; }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (size >= maxBytes) fs.renameSync(file, `${file}.1`);
  }
  // Never throws: a full disk must not fail the user's chat turn. The failure goes to onError,
  // which web.mjs wires to the audit log (R5: surfaced, not swallowed).
  function record({ provider, model, outcome, ms }) {
    const c = currentAiFeature();
    const out = OUTCOMES.has(outcome) ? (outcome === 'ok' && c.fallback ? 'fallback' : outcome) : 'error';
    const line = JSON.stringify({ t: now().toISOString(), feature: clean(c.feature, 48), provider: clean(provider, 24),
      model: clean(model || 'default'), outcome: out, ms: Math.max(0, Math.round(Number(ms) || 0)) });
    try { rotateIfFull(); fs.appendFileSync(file, `${line}\n`); }
    catch (e) { onError(e); }
  }
  // Time fn() and record it. isOk(result) judges a resolved result (runClaude resolves {ok:false}).
  async function timed(provider, model, fn, isOk = () => true) {
    const t0 = Date.now();
    try {
      const r = await fn();
      record({ provider, model, outcome: isOk(r) ? 'ok' : 'error', ms: Date.now() - t0 });
      return r;
    } catch (e) {
      record({ provider, model, outcome: 'error', ms: Date.now() - t0 });
      throw e;
    }
  }
  return { file, record, timed };
}

// Lines from <file>.1 then <file>; a missing file is an empty log, a bad line is skipped
// (a line cut by a crash mid-append must not hide the rest of the week).
const LINE_START = '{"t":';   // how record() begins every line (JSON.stringify keeps the key order)
function readLines(file) {
  const out = [];
  for (const f of [`${file}.1`, file]) {
    let txt = '';
    try { txt = fs.readFileSync(f, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const s of txt.split('\n')) {
      if (!s.trim()) continue;
      try { out.push(JSON.parse(s)); continue; } catch { /* a torn line: its own text is skipped on purpose, see above */ }
      // The next call was appended right after the torn text, on the same line: that whole call is kept.
      // A crash that cut only the newline leaves a WHOLE call before it: every whole call on the line is kept.
      // (A string value never holds LINE_START: JSON.stringify writes its quotes as \".)
      for (const part of s.split(LINE_START).slice(1)) {
        try { out.push(JSON.parse(LINE_START + part)); } catch { /* torn: skipped on purpose, see above */ }
      }
    }
  }
  return out;
}

// Calls per provider over the last `days`: [{ provider, calls, ok, fallback, error, avgMs }], most calls first.
export function summarizeAiCalls(file, { now = Date.now(), days = SUMMARY_DAYS } = {}) {
  const since = now - days * DAY_MS;
  const by = new Map();
  for (const e of readLines(file)) {
    const t = Date.parse(e.t);
    if (!Number.isFinite(t) || t < since) continue;
    const k = String(e.provider || '-');
    const row = by.get(k) || { provider: k, calls: 0, ok: 0, fallback: 0, error: 0, totalMs: 0 };
    row.calls += 1;
    if (OUTCOMES.has(e.outcome)) row[e.outcome] += 1;
    row.totalMs += Number(e.ms) || 0;
    by.set(k, row);
  }
  return [...by.values()].map(({ totalMs, ...r }) => ({ ...r, avgMs: Math.round(totalMs / r.calls) }))
    .sort((a, b) => b.calls - a.calls);
}
