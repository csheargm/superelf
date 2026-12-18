// Shared by the nightly auto-fix suites (test/nightly-review-autofix*.test.mjs): the real core lane over a throwaway
// checkout, a local bare remote and a FAKE GitHub; the agent is a stand-in that writes web/notes.md.
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, tgit, advanceMain } from './helpers-selfpub.mjs';
import { coreChatTurn } from '../lib/selfpub/chat.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { selfpubOptions } from '../lib/selfpub/routes.mjs';
import { getChange, NIGHTLY_ORIGIN } from '../lib/selfpub/state.mjs';
import { publishNightly } from '../lib/nightly-review/fix.mjs';
import { nightlyJobs } from '../lib/nightly-review/wire.mjs';
import { FAKE_TOKEN } from './helpers-fake-github.mjs';
import { skipIf } from './helpers-skip.mjs';

export const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

export const OWNER = { id: 'owner', role: 'owner' };
export const NOTES = 'web/notes.md';   // a web/ file (Try it applies) that needs no browser render: ready on any test box
// The trusted test fails when web/notes.md says BOOM: "checks failed" without any agent-written code running.
export const GUARD = "import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('ok', () => { for (const f of ['web/home.css', 'web/notes.md']) if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('BOOM')) throw new Error('boom in ' + f); });\n";
export const okRender = async () => ({ ok: true, shots: ['x.png'] });

export function setup() {
  const fx = selfpubFixture({ web: true });   // the real web/: today's shell (web/shell-parts.json), not an old-shell copy
  advanceMain(fx, { 'test/public-privacy.test.mjs': GUARD });
  return fx;
}
// The agent: what it writes per turn (BOOM = a failing check). Every message it got is kept.
export function agentOf(texts) {
  const seen = [];
  const runAgent = async ({ cwd, message }) => {
    seen.push(message);
    fs.writeFileSync(path.join(cwd, NOTES), texts[Math.min(seen.length, texts.length) - 1]);
    return { reply: `I changed ${NOTES}.`, toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, NOTES) } }] };
  };
  return { seen, runAgent };
}
export const cfgOf = (fx, gh) => ({ selfpub_root: fx.root, github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare,
  publish_poll_ms: 5, publish_max_polls: 3, publish_terms_root: fx.terms });
export const seedBase = (fx, gh) => gh.st.commits.set(tgit(fx.bare, 'rev-parse', 'main').trim(), { tree: { sha: 'basetree' }, parents: [] });

export function deps(fx, gh, runAgent, extra = {}) {
  const cfg = cfgOf(fx, gh), audits = [], published = [];
  return { audits, published, d: { sroot: fx.root, cfg, audit: (ev, a) => audits.push({ ev, ...a }),
    runTurn: (request) => { seedBase(fx, gh); return coreChatTurn({ user: OWNER, origin: { fromApp: false }, demo: false, request, convoId: '', startedBy: NIGHTLY_ORIGIN, cfg, runAgent, render: okRender, cloneUrl: fx.bare, line: () => {} }); },
    publish: (id) => { published.push({ id, startedBy: getChange(fx.root, id).startedBy }); return publishNightly({ sroot: fx.root, options: selfpubOptions(cfg, fx.terms), ownerId: OWNER.id }, id); },
    ...extra } };
}
export const opts = (o = {}) => ({ request: 'Nightly review fixes 2026-11-29. Fix web/notes.md.', retries: 2, waitMs: 20000, deadline: Date.now() + 120000, ...o });
export const fresh = (fx, message = '改 superelf：x', extra = {}) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message, convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['ok\n']).runAgent, render: okRender, cfg: {}, ...extra });

// docs/adr/0063: the night through the REAL wiring (lib/nightly-review/wire.mjs nightlyJobs): its phase-A checkouts (each a
// selfpub root of its own), its put-together turn (fix-apply.mjs) and its one publish in the node's lane. Only the model
// (runAgent), Codex and the verify pass are stand-ins; the lane, its guards, the publish gate and the fake GitHub are real.
// findings: what Codex finds once per repo folder (a list, or { <folder name>: list }). nightly: extra nightly_review settings.
export function wiredNight(fx, gh, runAgent, findings, nightly = {}) {
  const dir = path.join(fx.d, 'nr'), seen = new Set(), gated = { turns: 0 };
  const cfg = { ...cfgOf(fx, gh), users: [OWNER], claude_cmd: 'claude',
    nightly_review: { enabled: true, dir, repos: [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }], fix_retries: 0, ...nightly } };
  const jobs = nightlyJobs({ cfg, root: fx.terms, audit: () => {}, enqueue: (f) => f(), version: () => 'v5.0.0', trashConvo: () => false,
    runClaude: async ({ prompt }) => (/does not code/.test(prompt) ? { ok: false, text: 'plain-words pass off in this test' } : { ok: true, text: 'CONFIRMED\nchecked the line' }),
    codex: async ({ cwd }) => { const first = !seen.has(cwd); seen.add(cwd);
      return { ok: true, text: first ? JSON.stringify(Array.isArray(findings) ? findings : findings[path.basename(cwd)] || []) : '[]' }; },
    // As web.mjs: over.enqueue (the deadline gate) is the model turn's way into the agent queue, and an answer that is not
    // ok is a failed agent (lib/selfpub/chat.mjs coreDeps).
    coreTurn: (owner, request, convoId, startedBy, { enqueue: gate, ...over } = {}) => { seedBase(fx, gh);
      const viaGate = gate ? async (a) => { gated.turns++; const r = await gate(async () => ({ ok: true, v: await runAgent(a) }));
        if (!r.ok) throw Object.assign(new Error(r.text), { code: 'AGENT_FAILED' }); return r.v; } : runAgent;
      return coreChatTurn({ user: owner, origin: { fromApp: false }, demo: false, request, convoId, startedBy, cfg, runAgent: viaGate, render: okRender, cloneUrl: fx.bare, line: () => {}, ...over }); } });
  return { dir, cfg, gated, run: () => jobs['nightly-review'].run(OWNER, {}) };
}

// What a real GitHub merge does: main gets exactly the PR's files (gh.files reads the PR's tree from the fake).
// A tree entry with sha null is a deletion (lib/publish/github.mjs sends those; the fake holds no blob for it): the
// file goes from main too. Skipped, main kept a file the published change removed (nightly review 2026-12-18).
export function applyPr(fx, gh, pr) {
  tgit(fx.work, 'fetch', '-q', 'origin'); tgit(fx.work, 'checkout', '-q', '-B', 'main', 'origin/main'); tgit(fx.work, 'checkout', '-qb', 'selfbranch');
  const gone = new Set(gh.st.trees.get(gh.st.commits.get(pr.headSha).tree.sha).tree.filter((e) => e.sha === null).map((e) => e.path));
  for (const [rel, buf] of Object.entries(gh.files(pr))) {
    if (!buf && !gone.has(rel)) throw new Error(`applyPr: no blob for ${rel} and it is not a deletion`);
    if (!buf) { fs.rmSync(path.join(fx.work, rel), { force: true }); continue; }
    fs.mkdirSync(path.dirname(path.join(fx.work, rel)), { recursive: true }); fs.writeFileSync(path.join(fx.work, rel), buf); }
  tgit(fx.work, 'add', '-A'); tgit(fx.work, 'commit', '-qm', 'feat(self): change'); tgit(fx.work, 'checkout', '-q', 'main');
  tgit(fx.work, 'merge', '-q', '--no-ff', 'selfbranch', '-m', pr.mergeTitle); tgit(fx.work, 'push', '-q', 'origin', 'main'); tgit(fx.work, 'branch', '-qD', 'selfbranch');
}
