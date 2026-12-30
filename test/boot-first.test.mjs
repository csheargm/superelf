// PABootFirst (web/boot-first.js), ADR 0060 phase P2: the last app opens before the boot's loaders. makeBootFirst is
// cut from the composed shell and run on fakes; then the wiring in the shell is pinned. The "Must hold" of P2:
// first run, a signed-out boot, sign-in and sign-out behave as before, and no app gets data of a signed-out user.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, between } from './helpers-app.mjs';

const BLOCK = between(SHELL, '/* ══ PA_BOOT_FIRST_BEGIN', 'PA_BOOT_FIRST_END ══ */');
assert.ok(BLOCK, 'the PA_BOOT_FIRST block is in the composed shell');
const CORE = BLOCK.slice(0, BLOCK.indexOf('const PABootFirst='));
// eslint-disable-next-line no-new-func
const { makeBootFirst } = new Function(`${CORE}\nreturn { makeBootFirst };`)();

// A shell on fakes: restore() opens {u:'u1', s:'notes'} unless told otherwise; the list holds it unless told otherwise.
function harness({ on = true, token = 'tok', who = 'u1', pending = false, opens = true, listed = true } = {}) {
  const log = [];
  let front = null, uid = null;
  const recs = [{ id: 'fr' }, { id: 'held' }];
  const d = {
    on: () => on, token: () => token, who: () => who, pending: () => pending,
    restore: async () => { log.push('restore'); if (opens) front = { u: 'u1', s: 'notes' }; return opens; },
    front: () => front, uid: () => uid, listed: () => listed,
    forget: () => log.push('forget'), home: () => { log.push('home'); front = null; }, leave: () => { log.push('leave'); front = null; },
    frames: () => recs, signedIn: () => log.push('signedIn'), after: () => log.push('prefs'), promote: (s) => log.push('promote ' + s),
  };
  return { bf: makeBootFirst(d), log, recs, setUid: (v) => { uid = v; }, setFront: (v) => { front = v; } };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('switch off: nothing is tried, nothing waits, and the boot\'s own restore runs after the loaders as before', async () => {
  const h = harness({ on: false });
  assert.equal(h.bf.start(), false);
  assert.equal(h.bf.settled(true), null, 'ensureToken does not wait');
  assert.equal(h.bf.gate(h.recs[0]), null, 'the broker does not wait');
  await h.bf.after();
  assert.equal(h.bf.needsRestore(), true);
  assert.deepEqual(h.log, [], 'no restore, no close, no prefs: today\'s boot');
});

test('MUST HOLD first run and signed-out boot: no session or no remembered account opens nothing early', async () => {
  for (const o of [{ token: '' }, { who: null }, { pending: true }]) {
    const h = harness(o);
    assert.equal(h.bf.start(), false, JSON.stringify(o));
    assert.equal(h.bf.gate(null), null);
    assert.equal(h.bf.needsRestore(), true, 'the boot\'s own restore stays, after sign-in as before');
    await tick(); assert.deepEqual(h.log, []);
  }
});

test('switch on, the node says yes for the same account: the app opened first is kept; its requests wait until then', async () => {
  const h = harness();
  assert.equal(h.bf.opening(), false, 'not before start');
  assert.equal(h.bf.start(), true);
  assert.equal(h.bf.opening(), true, 'the early open: the srcdoc route until the ping answers');
  await tick();
  assert.deepEqual(h.log, ['restore'], 'opened before any loader');
  const g = h.bf.gate(h.recs[0]);
  assert.ok(g instanceof Promise, 'the broker waits while the sign-in is undecided');
  let answered = null; g.then((v) => { answered = v; });
  await tick(); assert.equal(answered, null, 'still waiting');
  h.setUid('u1');
  await h.bf.settled(true);
  assert.equal(answered, true, 'the waiting request goes on');
  assert.equal(h.bf.gate(h.recs[0]), null, 'later requests do not wait');
  assert.equal(h.bf.opening(), false, 'decided: later opens take the probe\'s route');
  await h.bf.after();
  assert.deepEqual(h.log, ['restore', 'signedIn', 'promote notes', 'prefs']);
  assert.equal(h.bf.needsRestore(), false, 'never a second restore for one launch (NO CRASH LOOP)');
});

test('switch on, offline (no node at all): the remembered sign-in stands, as ensureToken does today', async () => {
  const h = harness();
  h.bf.start(); h.setUid('u1');
  await h.bf.settled('offline');
  assert.equal(h.bf.gate(h.recs[0]), null);
  assert.ok(!h.log.includes('leave'));
});

for (const [name, p, uid] of [['a refused session (signed out elsewhere, removed account)', false, null], ['another account on this token', true, 'u2']]) {
  test(`MUST HOLD no data of a signed-out user: ${name} closes the early app and drops its waiting requests`, async () => {
    const h = harness();
    h.bf.start();
    const g = h.bf.gate(h.recs[0]);
    h.setUid(uid);
    await h.bf.settled(p);
    assert.equal(await g, false, 'a request that waited gets nothing');
    assert.ok(h.log.includes('leave'), 'the app view is closed before the sign-in dialog');
    assert.ok(!h.log.includes('home'), 'without goHome\'s loaders: nothing asked of the node with a refused token');
    for (const r of h.recs) assert.equal(await h.bf.gate(r), false, 'the closed page and any page held while leaving get nothing more');
    assert.equal(h.bf.gate({ id: 'next app' }), null, 'an app opened after the new sign-in is served as usual');
    assert.equal(h.bf.needsRestore(), true, 'after sign-in the boot\'s own restore runs, as today');
    await h.bf.after(); assert.ok(!h.log.includes('prefs'));
  });
}

test('the remembered list still had the app but the node\'s fresh one does not: Home, and it is forgotten', async () => {
  const h = harness({ listed: false });
  h.bf.start(); h.setUid('u1'); await h.bf.settled(true);
  await h.bf.after();
  assert.deepEqual(h.log.slice(-2), ['forget', 'home']);
});

test('the user moved on before the loaders ended (another app or Home): the early app is not touched again', async () => {
  const h = harness({ listed: false });
  h.bf.start(); h.setUid('u1'); await h.bf.settled(true);
  h.setFront({ u: 'u1', s: 'bible' });
  await h.bf.after();
  assert.ok(!h.log.includes('home') && !h.log.includes('prefs'));
});

test('restore opened nothing (off, gone, crash mark): no second restore, so a crash mark read once is not undone', async () => {
  const h = harness({ opens: false });
  h.bf.start(); h.setUid('u1'); await h.bf.settled(true); await h.bf.after();
  assert.equal(h.bf.needsRestore(), false);
  assert.deepEqual(h.log, ['restore']);
});

test('wiring in the composed shell: start before ensureToken, settled inside it once UID is set, the broker gate, after() before the restore', () => {
  const boot = SHELL.slice(SHELL.indexOf('PASW.start();'), SHELL.indexOf('PASW.prefetch(UID);'));
  assert.ok(boot.indexOf('PABootFirst.start();') < boot.indexOf('await ensureToken();'), 'the early open comes before the sign-in and the loaders');
  assert.ok(boot.indexOf('await PABootFirst.after();') > boot.indexOf('await Promise.allSettled('), 'the list check after the loaders');
  assert.match(boot, /await PABootFirst\.after\(\);[^\n]*\n\s*if\(!frameSlug\(\)&&PABootFirst\.needsRestore\(\)\) PALastApp\.restore\(\);/);
  assert.match(SHELL, /const p=await ping\(\), signed=p===true\|\|\(p==='offline'&&\(UID=PASW\.recall\(SW_UID_KEY\)\)\), early=PABootFirst\.settled\(signed\?p:false\); if\(early\) await early;/,
    'settled after UID is set: the gate never lets an app read under UID null');
  // The gate sits right below the open-url branch (no await may come before that branch: a tap's activation,
  // test/note-link.test.mjs). Above it only device-local answers: nothing reaches the node or the notes.
  const head = SHELL.indexOf("window.addEventListener('message',async(e)=>{");
  const gate = SHELL.indexOf('} else if(PABootFirst.gate(fr)&&!(await PABootFirst.gate(fr))){', head);
  assert.ok(head > 0 && gate > SHELL.indexOf("m.kind==='open-url'", head), 'the broker waits on the gate, below the open-url branch');
  assert.match(SHELL.slice(gate, gate + 900), /\)\)\{[^]*?\n\s*return;\n\s*\} else if\(!fr\.edit [^]*?return reply\(\{ok:false,[^]*?\n\s*\} else if\(m\.kind==='data'\)\{/, 'a refused or undecided page gets nothing past the gate');
  // One exception (owner iPad 2026-12-20): the PUBLIC Bible text, which the worker answers from this device; a miss meets the
  // node's own sign-in check on /api/bible (test/bible-open-device.test.mjs pins the kinds on each side of the gate).
  const above = SHELL.slice(head, gate).replace(/^\s*\/\/.*$/gm, '');
  assert.equal((above.match(/relayCall\('\/api\/bible\?book=/g) || []).length, 1, 'the Bible text, once');
  assert.doesNotMatch(above.replace(/relayCall\('\/api\/bible\?book=[^\n]*/, ''), /relayCall\(|\bapi\(|PALocalSave\.|PAOffline\.read|fetch\(/, 'nothing else above the gate reaches the node or the notes');
  assert.match(boot, /PAUpdate\.check\(\{prompt:PACacheFirst\.afterReload\(\),moment:updLaunch\}\)/, 'the boot\'s update check: by itself only at the launch moment (web/update.js, ADR 0068), under the early app too');
  assert.match(SHELL, /preferDoc:\(probe\)=>PACacheFirst\.bootFirst\(\)&&[^\n]*\(PAOffline\.offline\(\)\|\|\(!probe&&PABootFirst\.opening\(\)&&!PACacheFirst\.raceOn\(\)\)\)/, 'srcdoc only offline, or for the early open when the shell race cannot tell (a cached shell takes srcdoc by itself); the switch read through the one reader');
});

// The route half of P2 (web/sw-client.js swFrameLoad): srcdoc while the probe is undecided or offline, with the switch on.
const SWC = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
// eslint-disable-next-line no-new-func
const { swFrameLoad } = new Function(`${SWC.slice(0, SWC.indexOf('const PASW=makeSwClient('))}\nreturn { swFrameLoad };`)();
function routeRun(preferDoc, probe) {
  const attrs = {}, fr = { src: '', srcdoc: undefined, getAttribute: (n) => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = v; }, removeAttribute: (n) => { delete attrs[n]; } };
  const d = { frame: () => fr, cachedShell: () => false, preferDoc, loadSrc: (f, u) => { f.src = u; }, loadDoc: (f, h) => { f.srcdoc = h; }, fetchText: async () => '<p>from the worker' };
  swFrameLoad(d, 'src', 'u1', 'notes', probe);
  return fr;
}
test('route: switch on, the probe undecided or the device offline → srcdoc through the worker; switch off → the probe\'s route as before', async () => {
  const seen = [];
  const on = (offline) => (probe) => { seen.push(probe); return !probe || offline; };
  assert.equal(routeRun(on(false), '').src, '', 'probe undecided: no direct load');
  assert.equal(routeRun(on(false), '').getAttribute('data-app'), '/app/u1/notes/', 'srcdoc: the frame names the app at once');
  assert.equal(routeRun(on(true), 'src').getAttribute('data-app'), '/app/u1/notes/', 'offline: srcdoc even where the probe chose src');
  assert.equal(routeRun(on(false), 'src').src, '/app/u1/notes/', 'online and decided: the probe\'s route');
  assert.equal(routeRun(() => false, '').src, '/app/u1/notes/', 'switch off: today\'s src route');
  assert.equal(routeRun(undefined, '').src, '/app/u1/notes/', 'no preference given (older callers): today\'s route');
  assert.deepEqual(seen.slice(0, 2), ['', ''], 'the probe state reaches the preference');
});
