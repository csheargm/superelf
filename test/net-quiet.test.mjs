// PANet (web/net-quiet.js): a network failure puts no red notice on screen; a real refusal still does.
// Owner iPhone 2026-12-16 (network off): red notices stayed over a note that opened, over Settings, and twice over a
// note not on the device. Part 1 runs the REAL file; part 2 scans every app copy and component for a reply's error put
// on a red surface WITHOUT going through PANet.report (heuristic: known limits below), with a control that proves the
// scan can fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SRC = read('web/net-quiet.js');

// The real file in a fake window: message listeners kept, timers run at once on flush().
function load({ onLine = true } = {}) {
  const listeners = {}, timers = [], parent = {};
  const add = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
  // eslint-disable-next-line no-new-func
  const PANet = new Function('addEventListener', 'parent', 'setTimeout', 'navigator', `${SRC}\nreturn PANet;`)(add, parent, (f) => timers.push(f), { onLine });
  const post = (data, source = parent) => (listeners.message || []).forEach((f) => f({ data, source }));
  const fire = (t) => (listeners[t] || []).forEach((f) => f({}));
  const flush = () => { while (timers.length) timers.shift()(); };
  return { PANet, post, fire, flush, parent };
}

test('isNetFail: the shell\'s network codes are quiet; every real refusal is not', () => {
  const { PANet } = load();
  for (const code of ['offline', 'network', 'timeout']) assert.equal(PANet.isNetFail({ ok: false, code, error: 'x' }), true, code);
  // A LOAD outcome (web/note-ui.inline.html LOAD.failed) has the same shape: status/ok/code.
  assert.equal(PANet.isNetFail({ status: 'failed', ok: false, code: 'offline', error: 'x' }), true, 'a LOAD outcome');
  for (const code of ['unauthorized', 'server-error', 'not-found', 'too-large', 'bad-request', 'bad_data', 'relay-error', 'offline-full', 'offline-store', 'vanished', 'bak_present', 'corrupt', 'read_failed', '', undefined])
    assert.equal(PANet.isNetFail({ ok: false, code, error: 'x' }), false, `${code} stays a red failure`);
  assert.equal(PANet.isNetFail({ ok: true, code: 'offline' }), false, 'a success is never a failure');
  assert.equal(PANet.isNetFail(null), false); assert.equal(PANet.isNetFail('offline'), false, 'only a reply object');
});

test('report: a network failure calls nothing and answers false; a refusal calls show() once and answers true', () => {
  const { PANet } = load();
  let shown = 0; const show = () => { shown++; };
  assert.equal(PANet.report({ ok: false, code: 'network' }, show), false); assert.equal(shown, 0, 'quiet: the Offline pill is the sign');
  assert.equal(PANet.report({ ok: false, code: 'server-error', status: 500 }, show), true); assert.equal(shown, 1, 'a server 500 is still shown');
  assert.equal(PANet.report({ ok: false, error: 'no code at all' }, show), true); assert.equal(shown, 2, 'a code-less failure is shown (never guessed quiet)');
  assert.equal(PANet.report({ ok: false, code: 'offline' }), false, 'show is optional');
});

test('a timeout is quiet only while the Offline pill is shown: a slow but reachable node is said (review item 7)', () => {
  const t = load();
  let shown = 0; const show = () => { shown++; };
  assert.equal(t.PANet.quiet({ ok: false, code: 'timeout' }), false, 'online: not quiet');
  assert.equal(t.PANet.report({ ok: false, code: 'timeout' }, show), true); assert.equal(shown, 1, 'shown while the shell says online');
  assert.equal(t.PANet.quiet({ ok: false, code: 'network' }), true, 'network and offline stay quiet whatever the state');
  t.post({ pa: 'net', offline: true });
  assert.equal(t.PANet.report({ ok: false, code: 'timeout' }, show), false); assert.equal(shown, 1, 'offline: the pill is the sign');
  assert.ok(t.PANet.RETRY_MS > 0 && t.PANet.RETRY_MAX > 0, 'the curtain has a bounded own retry');
});

test('offline() and onBack(): the shell\'s {pa:\'net\'} and its prefs push set the state; the way back calls each callback once', () => {
  const t = load();
  assert.equal(t.PANet.offline(), false);
  let backs = 0; const stop = t.PANet.onBack(() => { backs++; });
  t.post({ pa: 'net', offline: true }); assert.equal(t.PANet.offline(), true);
  t.post({ pa: 'net', offline: true }); t.flush(); assert.equal(backs, 0, 'still offline: nothing to retry');
  t.post({ pa: 'net', offline: false }); t.flush(); assert.equal(backs, 1, 'back: retried once');
  t.post({ pa: 'net', offline: false }); t.flush(); assert.equal(backs, 1, 'online to online is not a return');
  t.post({ pa: 'prefs', offline: true, fontScale: 1 }); assert.equal(t.PANet.offline(), true, 'the prefs push carries it for a frame opened offline');
  t.post({ pa: 'net', offline: false }, { other: 'frame' }); assert.equal(t.PANet.offline(), true, 'only the shell (parent) is believed');
  t.post({ pa: 'net', offline: false }); t.flush(); assert.equal(backs, 2);
  stop(); t.post({ pa: 'net', offline: true }); t.post({ pa: 'net', offline: false }); t.flush(); assert.equal(backs, 2, 'a stopped callback is not called');
  t.fire('offline'); assert.equal(t.PANet.offline(), true, "the browser's own offline event too");
  assert.equal(load({ onLine: false }).PANet.offline(), true, 'a page opened with no network starts offline');
});

test('the calm line is Chinese first, then English, and says the note opens by itself', () => {
  const { PANet } = load();
  for (const s of Object.values(PANet.TXT)) assert.match(s, /^[一-鿿].* · [A-Z]/, s);
  assert.match(PANet.TXT.whenOnline, /opens by itself/);
  assert.match(PANet.TXT.slow, /slow/); assert.doesNotMatch(PANet.TXT.slow, /not on this device/, 'a slow node is never called a missing note');
});

test('web.mjs puts PANet on every app page ahead of the app\'s first script', () => {
  const web = read('web.mjs');
  assert.match(web, /PA_LANG_MARKER \+ PA_NET_MARKER \+ m\)/, 'placed with PALang, before the first script');
  assert.match(web, /html\.split\(PA_NET_MARKER\)\.join\('<script id="pa-net-script">' \+ nj \+ '<\/script>'\)/, 'the file itself');
  assert.match(web, /\{ file: PA_NET_JS_FILE \}\]\) \{/, 'and its edits rebuild the cached page');
});

// ── The scan ──────────────────────────────────────────────────────────────────────────────────────
// A red surface: the apps' paNotice / annNotice and a component's notice(). A call is a VIOLATION when its message
// carries a reply's error (`<name>.error` or PANote.notSavedText(<name>)) and it is not the body of a
// PANet.report(<reply>,()=> … ) callback. Known limits: a message built into a variable first (`why`) or passed
// through another function is not seen; the scan pins the shapes the code uses today, and the browser tests
// (test/quiet-offline-e2e.test.mjs) check the screens.
const FILES = ['workspace/apps/notes/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/notes/index.html',
  'workspace.example/apps/bible/index.html', 'shared-apps/notes/index.html', 'shared-apps/bible/index.html', 'web/reading-history.inline.html'];
const CALL = /(?<![\w.])(paNotice|annNotice|notice)\(/g;
const ERRORISH = /(?<![\w.])\w+\.error\b|notSavedText\(\w+\)/;
function callAt(s, open) {   // the text of a balanced call starting at its '(' (quotes respected)
  let d = 0, q = null;
  for (let j = open; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === '\\') j++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') q = c;
    else if (c === '(') d++;
    else if (c === ')' && --d === 0) return s.slice(open, j + 1);
  }
  return s.slice(open);
}
function violations(src) {
  const out = [];
  for (const m of src.matchAll(CALL)) {
    const before = src.slice(Math.max(0, m.index - 60), m.index);
    if (/function\s*$/.test(before) || /const\s+$/.test(before)) continue;   // the definition, not a call
    const args = callAt(src, m.index + m[0].length - 1);
    if (!ERRORISH.test(args)) continue;
    if (/PANet\.report\(\w+,\(\)=>$/.test(before)) continue;
    out.push(src.slice(0, m.index).split('\n').length + ': ' + (m[0] + args).slice(0, 90));
  }
  return out;
}

test('SCAN: no app copy or component shows a reply\'s error on a red surface except through PANet.report', () => {
  let calls = 0;
  for (const f of FILES) {
    const src = read(f);
    calls += [...src.matchAll(CALL)].length;
    assert.deepEqual(violations(src), [], `${f}: route these through PANet.report(reply,()=>…) (web/net-quiet.js)`);
  }
  assert.ok(calls > 60, `CONTROL: the scan saw the notice calls (${calls}), not an empty file list`);
});

test('SCAN CONTROL: unwrapping one call, or a component notice, makes the scan fail (R14)', () => {
  const live = read('workspace/apps/notes/index.html');
  const cut = live.replace("PANet.report(r,()=>paNotice(NOT_LOADED+' — '+r.error+WRITES_BLOCKED,'',ep));", "paNotice(NOT_LOADED+' — '+r.error+WRITES_BLOCKED,'',ep);");
  assert.notEqual(cut, live, 'the mutation matched the owner case (c) site');
  assert.equal(violations(cut).length, 1);
  assert.equal(violations("x; notice(TXT.notSaved+' — '+((r&&r.error)||'?'));").length, 1, 'a component notice');
  assert.equal(violations("else annNotice(PANote.notSavedText(r)+' x','',p);").length, 1, 'notSavedText counts as the reply\'s error');
  assert.equal(violations("paNotice('plain words','',k);").length, 0, 'a message with no reply error is not a violation');
});

test('every app copy that shows the stationery picture failure keeps it quiet for a network cause', () => {
  const live = read('workspace/apps/notes/index.html');
  assert.match(live, /PANet\.report\(r,\(\)=>paNotice\(STN_PIC_NOT_LOADED,'','stationery:'\+p\)\)/, 'owner case (a)');
  assert.match(live, /PANet\.report\(m,\(\)=>paNotice\(STN_NOT_LOADED\+' — '\+m\.error,'',STN_STORE\.INDEX\)\)/, 'the "+1 more" templates line');
});

test('all three Journal copies: a list read that fails for a network cause opens the calm curtain (listAgain), not a blank notebook', () => {
  for (const f of ['workspace/apps/notes/index.html', 'workspace.example/apps/notes/index.html', 'shared-apps/notes/index.html']) {
    const src = read(f);
    assert.match(src, /load:async\(\)=>\{\n\s+if\(S\.listFail\) return listAgain\(\);/, `${f}: the pad's load answers the list's failure first`);
    assert.match(src, /const calm=!\(typeof early!=='undefined'&&early\)&&PANet\.isNetFail\(r\); if\(calm\) S\.listFail=\{r,first:true\};/, `${f}: boot`);
    assert.match(src, /async function listAgain\(\)\{[\s\S]{0,400}S\.listFail=null; DATA\.blockAll\(''\);/, `${f}: a read list lifts the block and boots again`);
  }
  // The browser checks (test/quiet-offline-e2e.test.mjs 6 and 8) run the flows; this pins that no copy is left behind.
});

test('PANote\'s curtain: a timeout while online says slow and retries on its own bounded timer (review item 1)', () => {
  const src = read('web/note-ui.inline.html');
  assert.match(src, /const away=s\.lockCode!=='timeout'\|\|PANet\.offline\(\);/);
  assert.match(src, /showLock\(away\?PANet\.TXT\.notHere:PANet\.TXT\.slow,away\?PANet\.TXT\.whenOnline:PANet\.TXT\.retrying\)/);
  assert.match(src, /if\(calmTries<PANet\.RETRY_MAX\) calmT=setTimeout\(/);
});
