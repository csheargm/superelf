// 启动时打开上次的应用 · Open last app on launch (web/last-app.js). makeLastApp is cut from the shell as
// served and run against fakes; then the wiring is pinned in the composed shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';

const BLOCK = between(SHELL, '/* ══ PA_LAST_APP_BEGIN', 'PA_LAST_APP_END ══ */');
assert.ok(BLOCK, 'the PA_LAST_APP block is in the composed shell');
const CORE = BLOCK.slice(0, BLOCK.indexOf('const PALastApp='));
// eslint-disable-next-line no-new-func
const { makeLastApp, LAST_APP_SPEAK_MS, LAST_APP_DIED_TXT } = new Function(`${CORE}\nreturn { makeLastApp, LAST_APP_SPEAK_MS, LAST_APP_DIED_TXT };`)();

function harness({ apps = [{ uid: 'u1', name: 'notes' }], speaks = true, store = {}, broken = false, tab = 't1', live = [] } = {}) {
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
    notice: (m) => { log.notices = (log.notices || []).concat(m); },
    tab, alive: async (id) => { log.asked = (log.asked || []).concat(id); return live.includes(id); },
  };
  return { la: makeLastApp(d), log, store };
}

test('off by default: nothing is remembered and launch stays Home', async () => {
  const { la, log, store } = harness();
  assert.equal(la.isOn(), false);
  la.remember('u1', 'notes', 'Journal');
  assert.deepEqual(store, {});
  assert.equal(await la.restore(), false);
  assert.equal(log.opened.length, 0);
});

test('on: the last opened app opens at launch', async () => {
  const { la, log } = harness();
  assert.equal(la.setOn(true), true);
  la.remember('u1', 'notes', 'Journal'); la.running(false);   // the page was left (pagehide) before this launch
  assert.equal(await la.restore(), true);
  assert.deepEqual(log.opened, [['u1', 'notes', 'Journal']]);
  assert.equal(log.timers[0].ms, LAST_APP_SPEAK_MS);
  log.timers[0].fn();
  assert.equal(log.home, 0, 'a page that spoke stays open');
});

test('an app that is gone from the list is not opened, and is forgotten', async () => {
  const { la, log, store } = harness({ apps: [{ uid: 'u1', name: 'other' }] });
  la.setOn(true); la.remember('u1', 'notes', 'Journal'); la.running(false);   // the page was left (pagehide) before this launch
  assert.equal(await la.restore(), false);
  assert.equal(log.opened.length, 0);
  assert.equal(la.last(), null);
  assert.equal(store.pa_lastapp_on, '1', 'the setting itself stays on');
});

test('an app whose page never speaks sends the shell Home and is forgotten', async () => {
  const { la, log } = harness({ speaks: false });
  la.setOn(true); la.remember('u1', 'notes', 'Journal'); la.running(false);   // the page was left (pagehide) before this launch
  assert.equal(await la.restore(), true);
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
  assert.match(boot, /^reopenAfterUpdate\(\);[^\n]*\n\s*openFromLink\(\);[^\n]*\n\s*await PABootFirst\.after\(\);[^\n]*\n\s*if\(!frameSlug\(\)&&PABootFirst\.needsRestore\(\)\) PALastApp\.restore\(\);/);   // P2: an early open (web/boot-first.js) is never restored twice
  assert.match(SHELL, /id="pLastApp"[^>]*> 启动时打开上次的应用 · Open last app on launch/);
  assert.match(SHELL, /\$\('#pLastApp'\)\.checked=PALastApp\.isOn\(\);/);
  // The value read BEFORE the PUT is the one kept, not a box ticked while Save was pending (GPT review 2026-12-09).
  assert.match(SHELL, /const lastOn=\$\('#pLastApp'\)\.checked;[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*_cfgSaving=true;/);   // comment lines only between: no code runs in the gap
  assert.match(SHELL, /if\(!PALastApp\.setOn\(lastOn\)\)\{ alert\(/);
  assert.match(SHELL, /markNewSel\('#pLastAppWrap','last-app'\);/, 'the one-time new-feature dot on the row');
});

// GPT review 2026-12-09: the user goes Home and reopens the same app before the watchdog fires. Every open
// passes remember(), so the watchdog sees a later open and leaves that app alone.
test('the watchdog leaves an app the user reopened by hand before it fired', async () => {
  const { la, log } = harness({ speaks: false });
  la.setOn(true); la.remember('u1', 'notes', 'Journal'); la.running(false);   // the page was left (pagehide) before this launch
  assert.equal(await la.restore(), true);
  la.remember('u1', 'notes', 'Journal');          // Home, then the user opens Journal again (openApp → remember)
  log.timers[0].fn();
  assert.equal(log.home, 0, 'the manually reopened app is not closed');
  assert.equal(la.last().s, 'notes', 'and it is still remembered');
});

// NO CRASH LOOP (owner iPad video 2026-12-14): the Journal took Safari's page down, Safari reloaded it, the shell opened
// the Journal again and it went down again ("A problem repeatedly occurred"). A page that dies clears nothing, so a launch
// that finds the app still marked as running stays Home once, says why, and keeps the app for the next launch.
test('a launch after the page died inside the app stays Home once and says so', async () => {
  const { la, log } = harness();
  la.setOn(true); la.remember('u1', 'notes', 'Journal');   // the app is open on screen; then the page dies (no pagehide)
  assert.equal(await la.restore(), false, 'the launch after the crash stays Home');
  assert.equal(log.opened.length, 0);
  assert.deepEqual(log.notices, [LAST_APP_DIED_TXT], 'the user is told why (R5)');
  assert.match(LAST_APP_DIED_TXT, /^上次打开的应用意外关闭.* · The last app closed unexpectedly/, '中文 first, then English');
  assert.equal(la.last().s, 'notes', 'the app is still remembered');
  assert.equal(await la.restore(), true, 'the NEXT launch opens it again: one Home, not a lost setting');
});

test('a page left on purpose (hidden or closed) opens the app again at the next launch', async () => {
  const { la, log } = harness();
  la.setOn(true); la.remember('u1', 'notes', 'Journal');
  la.running(false);                                         // pagehide / hidden
  assert.equal(await la.restore(), true);
  assert.deepEqual(log.opened, [['u1', 'notes', 'Journal']]);
  assert.equal(log.notices, undefined, 'no crash notice after a clean exit');
});

test('wiring: a hidden or closed page clears the running mark, a page back on screen in an app sets it', () => {
  assert.match(BLOCK, /addEventListener\('pagehide',\(\)=>PALastApp\.running\(false\)\);/);
  assert.match(BLOCK, /addEventListener\('visibilitychange',\(\)=>PALastApp\.running\(document\.visibilityState==='visible'&&!!frameSlug\(\)\)\);/);
});

// ANOTHER TAB IS NOT A CRASH (nightly review 2026-12-14): localStorage is shared by every tab, so a second window
// opened while the first had an app on screen read the first window's mark as a crash: a false warning, and no app.
test('a second tab opened beside a live tab that shows an app is not a crash: no warning, the app opens', async () => {
  const store = {};
  const a = harness({ store, tab: 'tabA' });
  a.la.setOn(true); a.la.remember('u1', 'notes', 'Journal');             // tab A: the Journal is on screen
  const b = harness({ store, tab: 'tabB', live: ['tabA'] });               // tab B launches; A still lives
  assert.equal(await b.la.restore(), true, 'the second tab opens the last app');
  assert.deepEqual(b.log.asked, ['tabA'], 'it asked whether the page that left the mark still lives');
  assert.equal(b.log.notices, undefined, 'no crash warning');
  const c = harness({ store: { ...store, pa_last_app_run: 'tabA' }, tab: 'tabC', live: [] });
  assert.equal(await c.la.restore(), false, 'CONTROL (R14): the same mark from a page that is gone is still a crash');
  assert.deepEqual(c.log.notices, [LAST_APP_DIED_TXT]);
});

test('a window going to the back clears only its own mark; a mark from before pages had ids still reads as a crash', async () => {
  const store = {};
  const a = harness({ store, tab: 'tabA' }), b = harness({ store, tab: 'tabB' });
  a.la.setOn(true); a.la.remember('u1', 'notes', 'Journal');
  b.la.running(false);                                                      // tab B is hidden: A's mark stays
  assert.equal(store.pa_last_app_run, 'tabA');
  a.la.running(false);
  assert.equal('pa_last_app_run' in store, false, 'its own page clears it');
  const old = harness({ store: { pa_lastapp_on: '1', pa_last_app: JSON.stringify({ u: 'u1', s: 'notes', t: 'Journal' }), pa_last_app_run: '1' } });
  assert.equal(await old.la.restore(), false); assert.deepEqual(old.log.notices, [LAST_APP_DIED_TXT]);
});

test('an app the user opens while the launch still asks about the other tab is not replaced', async () => {
  const store = {}; const a = harness({ store, tab: 'tabA' });
  a.la.setOn(true); a.la.remember('u1', 'notes', 'Journal');
  const b = harness({ store, tab: 'tabB', live: ['tabA'] });
  const r = b.la.restore(); b.la.remember('u1', 'bible', 'Bible');           // openApp by hand before the answer
  assert.equal(await r, false); assert.equal(b.log.opened.length, 0);
});

test('wiring: each page holds a lock named after its id, and the question about another page has a time limit', () => {
  assert.match(BLOCK, /navigator\.locks\.request\(LAST_APP_LOCK\+LAST_APP_TAB,/);
  assert.match(BLOCK, /l\.name===LAST_APP_LOCK\+id/);
  assert.match(BLOCK, /setTimeout\(\(\)=>res\(false\),LAST_APP_ALIVE_MS\)/);
});

// A launch that finds a dead page's mark asks alive() and waits; a page that opens an app meanwhile writes its own mark.
// The launch cleared the key after the answer, so it erased a mark it never read (CI webkit 2/3, run 49301774282).
test('a launch clears only the dead mark it read, never a mark another page wrote while it asked', async () => {
  const store = { pa_lastapp_on: '1', pa_last_app: JSON.stringify({ u: 'u1', s: 'notes', t: 'Journal' }), pa_last_app_run: 'gone' };
  const b = harness({ store, tab: 'tabB' });
  const r = b.la.restore(); store.pa_last_app_run = 'tabC';                  // tab C opens an app before the answer
  assert.equal(await r, false); assert.deepEqual(b.log.notices, [LAST_APP_DIED_TXT], 'the dead mark is still a crash');
  assert.equal(store.pa_last_app_run, 'tabC', "tab C's mark stands");
  const c = harness({ store: { ...store, pa_last_app_run: 'gone' }, tab: 'tabC' });
  await c.la.restore(); assert.equal('pa_last_app_run' in c.store, false, 'CONTROL (R14): an unchanged dead mark is cleared');
});
