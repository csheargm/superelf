// F1 of docs/adr/0068 (B1): from the last check until the new page replaces the old one, input must not reach the old
// page. updAutoReload (web/update.js) covers the whole page in the task of the last check, then reloads; if the new page
// has not replaced it within the commit limit, the navigation is stopped, the cover goes and the line shows.
// Run as written on a FAKE document: this checks the calls only (the cover is appended, the frame blurred, the cover
// focused, then the reload), not their effect. The effect is checked in a real browser, Chromium and WebKit, by
// test/stale-build-e2e.test.mjs: h and i (nothing reaches the old page after its last check) and l (keys typed on the
// cover never reach a box focused inside the frame). A fake cannot show that WebKit keeps sending keys to the box
// focused inside a blurred frame (K1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';

const BLOCK = between(SHELL, '/* ══ PA_UPDATE_BEGIN', 'PA_UPDATE_END ══ */');
const fn = (name) => { const m = new RegExp(`^function ${name}\\(\\w*\\)\\{[\\s\\S]*?\\n\\}$`, 'm').exec(BLOCK); assert.ok(m, `${name} is extractable`); return m[0]; };
const konst = (name) => new RegExp(`\\b${name}='([^']*)'`).exec(BLOCK)[1];

function run({ drain = false, commitMs = 0 } = {}) {
  const seq = [], timers = [], store = new Map(), body = { kids: [], appendChild: (c) => { body.kids.push(c); seq.push('cover'); } };
  const el = (tag) => { const e = { tag, style: {}, attrs: {}, focus: (o) => seq.push(`focus-cover:${JSON.stringify(o)}`), setAttribute: (k, v) => { e.attrs[k] = v; }, remove: () => { body.kids.splice(body.kids.indexOf(e), 1); seq.push('uncover'); } }; return e; };
  const frame = { blur: () => seq.push('blur-frame') };
  const document = { body, activeElement: frame, createElement: el, getElementById: (id) => body.kids.find((k) => k.id === id) || null };
  const env = {
    document, PASync: { inFlight: () => drain }, sessionStorage: { setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    PACacheFirst: { markFresh: () => seq.push('fresh'), afterReload: () => seq.push('fresh-cleared'), commitMs: () => commitMs },
    location: { reload: () => seq.push('reload') }, window: { stop: () => seq.push('stop') }, frameApp: () => ({ u: 'owner', s: 'notes', t: 'Notes' }),
    setTimeout: (f, ms) => { timers.push({ f, ms }); }, updMarkReady: () => seq.push('line'),
    REOPEN_KEY: konst('REOPEN_KEY'), UPDATE_COMMIT_MS: 3000, UPD_COVER_ID: konst('UPD_COVER_ID'), UPD_COVER_TXT: konst('UPD_COVER_TXT'),
  };
  // eslint-disable-next-line no-new-func
  const f = new Function(...Object.keys(env), `${fn('updCover')}\n${fn('updAutoReload')}\nreturn updAutoReload;`)(...Object.values(env));
  return { out: f(), seq, timers, store, body };
}

test('the reload by itself CALLS the cover first (appended, frame blurred, cover focused), then reloads, in one task', () => {
  const r = run();
  assert.equal(r.out, true);
  assert.deepEqual(r.seq, ['fresh', 'cover', 'blur-frame', 'focus-cover:{"preventScroll":true}', 'reload'], 'the calls, in this order, before the reload starts; nothing waits between (the effect: the e2e l)');
  const c = r.body.kids[0];
  assert.equal(c.tabIndex, -1, 'the cover can take focus (not in the tab order)');
  assert.equal(c.textContent, '更新中… · Updating…', 'bilingual, 中文 first');
  assert.match(c.style.cssText, /position:fixed;inset:0;z-index:2147483647;/, 'the whole page, above the app frame');
  assert.match(c.style.cssText, /pointer-events:auto;touch-action:none;/, 'it takes every press and touch');
  assert.equal(r.store.get('pa_refreshing'), '1'); assert.equal(JSON.parse(r.store.get(konst('REOPEN_KEY'))).s, 'notes', 'the open app comes back after the reload');
  assert.deepEqual(r.timers.map((t) => t.ms), [3000], 'the commit limit: PAUpdate\'s own when the config sets 0');
  assert.deepEqual(run({ commitMs: 900 }).timers.map((t) => t.ms), [900], 'the node\'s offline.update_commit_ms, read at use time');
});

test('not replaced within the commit limit: the navigation is stopped, the cover goes, the line shows; the marks are undone', () => {
  const r = run();
  r.timers[0].f();
  assert.deepEqual(r.seq.slice(5), ['stop', 'uncover', 'fresh-cleared', 'line'], 'stop BEFORE the cover goes: never a usable old page that reloads later');
  assert.equal(r.body.kids.length, 0);
  assert.equal(r.store.has('pa_refreshing'), false); assert.equal(r.store.has(konst('REOPEN_KEY')), false);
});

test('a queue drain at the last step: refused, nothing covered, nothing reloaded (the caller shows the line)', () => {
  const r = run({ drain: true });
  assert.deepEqual([r.out, r.seq, r.timers.length], [false, [], 0]);
});

test('wiring: the reload by itself goes through updAutoReload; a tap on the line or ↺ still reloads the plain way; keys are held while covered', () => {
  assert.match(BLOCK, /reload:\(o\)=>o&&o\.auto\?updAutoReload\(\):updateReload\(\),/);
  assert.match(BLOCK, /prepare:\(b\)=>PACacheFirst\.prepare\(location\.href,PACacheFirst\.readyMs\(\)\|\|UPDATE_READY_MS,b\),/, 'the shell this navigation will load, under the config limit, of the build decided on (G1)');
  assert.match(BLOCK, /window\.addEventListener\('keydown',\(e\)=>\{ if\(document\.getElementById\(UPD_COVER_ID\)\)\{ e\.preventDefault\(\); e\.stopImmediatePropagation\(\); \} \},true\);/);
  assert.match(BLOCK, /document\.querySelector\('dialog\[open\]'\)\|\|attachments\.length>0/, 'an open dialog is busy: a modal sits in the top layer, above any cover, and Settings holds typed text');
});
