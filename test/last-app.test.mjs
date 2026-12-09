// 启动时打开上次的应用 · Open last app on launch (web/last-app.js). makeLastApp is cut from the shell as
// served and run against fakes; then the wiring is pinned in the composed shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';

const BLOCK = between(SHELL, '/* ══ PA_LAST_APP_BEGIN', 'PA_LAST_APP_END ══ */');
assert.ok(BLOCK, 'the PA_LAST_APP block is in the composed shell');
const CORE = BLOCK.slice(0, BLOCK.indexOf('const PALastApp='));
// eslint-disable-next-line no-new-func
const { makeLastApp, LAST_APP_SPEAK_MS } = new Function(`${CORE}\nreturn { makeLastApp, LAST_APP_SPEAK_MS };`)();

function harness({ apps = [{ uid: 'u1', name: 'notes' }], speaks = true, store = {}, broken = false } = {}) {
  const log = { opened: [], home: 0, timers: [] };
  const d = {
    get: (k) => { if (broken) throw new Error('private'); return k in store ? store[k] : null; },
    set: (k, v) => { if (broken) throw new Error('private'); store[k] = v; },
    remove: (k) => { delete store[k]; },
    apps: () => apps,
    open: (u, s, t) => log.opened.push([u, s, t]),
    home: () => { log.home++; },
    spoke: () => speaks,
    setTimeout: (fn, ms) => log.timers.push({ fn, ms }),
  };
  return { la: makeLastApp(d), log, store };
}

test('off by default: nothing is remembered and launch stays Home', () => {
  const { la, log, store } = harness();
  assert.equal(la.isOn(), false);
  la.remember('u1', 'notes', 'Journal');
  assert.deepEqual(store, {});
  assert.equal(la.restore(), false);
  assert.equal(log.opened.length, 0);
});

test('on: the last opened app opens at launch', () => {
  const { la, log } = harness();
  assert.equal(la.setOn(true), true);
  la.remember('u1', 'notes', 'Journal');
  assert.equal(la.restore(), true);
  assert.deepEqual(log.opened, [['u1', 'notes', 'Journal']]);
  assert.equal(log.timers[0].ms, LAST_APP_SPEAK_MS);
  log.timers[0].fn();
  assert.equal(log.home, 0, 'a page that spoke stays open');
});

test('an app that is gone from the list is not opened, and is forgotten', () => {
  const { la, log, store } = harness({ apps: [{ uid: 'u1', name: 'other' }] });
  la.setOn(true); la.remember('u1', 'notes', 'Journal');
  assert.equal(la.restore(), false);
  assert.equal(log.opened.length, 0);
  assert.equal(la.last(), null);
  assert.equal(store.pa_lastapp_on, '1', 'the setting itself stays on');
});

test('an app whose page never speaks sends the shell Home and is forgotten', () => {
  const { la, log } = harness({ speaks: false });
  la.setOn(true); la.remember('u1', 'notes', 'Journal');
  assert.equal(la.restore(), true);
  log.timers[0].fn();
  assert.equal(log.home, 1);
  assert.equal(la.last(), null);
});

test('turning it off forgets the app; private mode reads as off and refuses to save', () => {
  const { la, store } = harness();
  la.setOn(true); la.remember('u1', 'notes', 'Journal');
  la.setOn(false);
  assert.deepEqual(store, {});
  const p = harness({ broken: true });
  assert.equal(p.la.isOn(), false);
  assert.equal(p.la.setOn(true), false, 'Settings is told the device would not keep it (R5)');
});

test('wiring: openApp remembers, boot restores after the update reopen, Settings saves per device', () => {
  assert.match(SHELL, /function openApp\(uid,slug,title\)\{[^\n]*PALastApp\.remember\(uid,slug,title\);/);
  const boot = SHELL.slice(SHELL.indexOf('reopenAfterUpdate();   //'));
  assert.match(boot, /^reopenAfterUpdate\(\);[^\n]*\n\s*openFromLink\(\);[^\n]*\n\s*if\(!frameSlug\(\)\) PALastApp\.restore\(\);/);
  assert.match(SHELL, /id="pLastApp"[^>]*> 启动时打开上次的应用 · Open last app on launch/);
  assert.match(SHELL, /\$\('#pLastApp'\)\.checked=PALastApp\.isOn\(\);/);
  // The value read BEFORE the PUT is the one kept, not a box ticked while Save was pending (GPT review 2026-12-09).
  assert.match(SHELL, /const lastOn=\$\('#pLastApp'\)\.checked;[^\n]*\n\s*_cfgSaving=true;/);
  assert.match(SHELL, /if\(!PALastApp\.setOn\(lastOn\)\)\{ alert\(/);
  assert.match(SHELL, /spoke:\(s,fr\)=>frameSlug\(\)!==s\|\|\(!!fr&&\$\('#fr'\)!==fr\)/, 'a replaced frame is not the restore\'s');
  assert.match(SHELL, /markNewSel\('#pLastAppWrap','last-app'\);/, 'the one-time new-feature dot on the row');
});

// GPT review 2026-12-09: the user goes Home and reopens the same app before the watchdog fires. The
// watchdog is handed the frame the restore opened, so it can tell the new frame is not its own.
test('the watchdog judges the frame the restore opened, not a later one of the same app', () => {
  const seen = []; const timers = []; let home = 0;
  const frames = ['restored-frame'];
  const rec = JSON.stringify({ u: 'u1', s: 'notes', t: 'Journal' });
  const la = makeLastApp({ get: (k) => (k.endsWith('_on') ? '1' : rec), set() {}, remove() {},
    apps: () => [{ uid: 'u1', name: 'notes' }], open() {}, home: () => { home++; },
    frame: () => frames[frames.length - 1],
    // The shell's rule: a frame other than the one handed in means the user moved on.
    spoke: (s, fr) => { seen.push([s, fr]); return fr !== frames[frames.length - 1]; },
    setTimeout: (fn) => timers.push(fn) });
  assert.equal(la.restore(), true);
  frames.push('manual-frame');                     // Home, then the user reopens Journal
  timers[0]();
  assert.deepEqual(seen[0], ['notes', 'restored-frame'], 'the watchdog asks about its own frame');
  assert.equal(home, 0, 'the manually reopened app is not closed');
});
