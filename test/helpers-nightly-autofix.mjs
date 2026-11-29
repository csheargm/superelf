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
export const opts = (o = {}) => ({ request: 'Nightly review fixes 2026-11-29. Fix web/notes.md.', retries: 2, ciRetries: 1, waitMs: 20000, deadline: Date.now() + 120000, ...o });
export const fresh = (fx, message = '改 superelf：x', extra = {}) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message, convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['ok\n']).runAgent, render: okRender, cfg: {}, ...extra });
