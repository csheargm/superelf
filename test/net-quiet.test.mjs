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
  assert.match(web, /put\(PA_NET_MARKER, \(\) => '<script id="pa-net-script">' \+ webFile\(PA_NET_JS_FILE\) \+ '<\/script>'\)/, 'the file itself');
  assert.match(web, /\{ file: PA_NET_JS_FILE \}, \.\.\.PDF_STAMP_FILES\]\) \{/, 'and its edits rebuild the cached page (the vendored PDF.js follows it, ADR 0067)');
});

// ── The scan ──────────────────────────────────────────────────────────────────────────────────────
// A red surface: the apps' paNotice / annNotice and a component's notice(). A call is a VIOLATION when it is not the
// body of a PANet.report(<reply>,()=> … ) callback, is not an 'info' (calm) notice, and EITHER its message carries a
// reply's error (`<name>.error` or PANote.notSavedText(<name>)) OR it follows a failed READ whatever its message (review
// round 2, F1: the Bible's "Could not list your notes" and "Chapter notes unreadable" carried no `.error` and stayed red
// offline). "Follows a failed read": its line (and the line before, for an `else`) tests ANN_BLOCKED, DATA.ST.failed or
// S.listFail, or tests `<v>.ok` / `<v>.status` where <v> was last assigned from `await` of a reader (DATA.read,
// paNotesList, <x>.read, a …List… call). A message built into a variable first counts too when that variable was last
// assigned from a reply's text or error (`<name>.text` / `<name>.error`) within the lines before (review round 4, P1:
// the Bible's photo notice went through `why`). Known limits: a reply passed through another function, a variable
// assigned further back, or a reader by another name is not seen; the browser tests (test/quiet-offline-e2e.test.mjs)
// check the screens.
const FILES = ['workspace/apps/notes/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/notes/index.html',
  'workspace.example/apps/bible/index.html', 'shared-apps/notes/index.html', 'shared-apps/bible/index.html', 'web/reading-history.inline.html'];
const CALL = /(?<![\w.])(paNotice|annNotice|notice)\(/g;
const ERRORISH = /(?<![\w.])\w+\.error\b|notSavedText\(\w+\)/;
const READ_MARK = /ANN_BLOCKED|ST\.failed|S\.listFail/;
const READER = /^(DATA\.read|paNotesList|\w+\.read|\w*[lL]ist(?:Read)?\w*)$/;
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
const REPLY_TEXT = /(?<![\w.])\w+\.(?:text|error)\b/;
// A variable in the call's arguments whose last assignment before the call (within 1500 chars) reads a reply's text or error.
function replyVar(src, at, args) {
  const back = src.slice(Math.max(0, at - 1500), at), bare = args.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
  for (const [v] of bare.matchAll(/(?<![\w.'])[A-Za-z_$][\w$]*(?![\w$]*\s*\()/g)) {
    const as = [...back.matchAll(new RegExp(`(?<![\\w.])${v.replace(/\$/g, '\\$')}\\s*=(?!=)([^;\\n]*)`, 'g'))].pop();
    if (as && REPLY_TEXT.test(as[1])) return true;
  }
  return false;
}
function afterFailedRead(src, at) {
  const lineStart = src.lastIndexOf('\n', at - 1) + 1, head = src.slice(lineStart, at);
  const prevStart = src.lastIndexOf('\n', lineStart - 2) + 1;
  const ctx = (/^\s*(else\b|\})/.test(head) ? src.slice(prevStart, lineStart) : '') + head;
  if (READ_MARK.test(ctx)) return true;
  const back = src.slice(Math.max(0, at - 2000), at);
  for (const [, v] of ctx.matchAll(/(?<![\w.])(\w+)(?:&&\1)?\.(?:ok|status)\b/g)) {
    const as = [...back.matchAll(new RegExp(`(?<![\\w.])${v}\\s*=\\s*await\\s+([\\w.]+)\\(`, 'g'))].pop();
    if (as && READER.test(as[1])) return true;
  }
  return false;
}
function violations(src) {
  const out = [];
  for (const m of src.matchAll(CALL)) {
    const before = src.slice(Math.max(0, m.index - 60), m.index);
    if (/function\s*$/.test(before) || /const\s+$/.test(before)) continue;   // the definition, not a call
    const args = callAt(src, m.index + m[0].length - 1);
    if (/,\s*'info'\s*[,)]/.test(args)) continue;   // a calm notice, not red
    if (!ERRORISH.test(args) && !afterFailedRead(src, m.index) && !replyVar(src, m.index, args)) continue;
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

test('SCAN CONTROL (F1): a red notice after a failed read is caught whatever its message (the two Bible sites as they were)', () => {
  const live = read('workspace/apps/bible/index.html');
  const list = live.replace("else PANet.report(r,()=>annNotice('无法列出笔记 · Could not list your notes — the list may be incomplete 列表可能不完整','',NOTES_LIST_KEY));",
    "else annNotice('无法列出笔记 · Could not list your notes — the list may be incomplete 列表可能不完整','',NOTES_LIST_KEY);");
  assert.notEqual(list, live, 'the mutation matched the listAugment site');
  assert.equal(violations(list).length, 1, 'the notes-list notice (paNotesList reply, no .error in its message)');
  const blocked = live.replace(/if\(ANN_BLOCKED\)\{ const b=annBlocked\(\); if\(!PANet\.report\(b,\(\)=>annNotice\(([^\n]*?),'',p\)\)\) annNotice\(PANet\.TXT\.writeLater,'info',ANN_LATER\+p\); return b; \}/,
    "if(ANN_BLOCKED){ annNotice($1,'',p); return {ok:false,error:ANN_BLOCKED}; }");
  assert.notEqual(blocked, live, 'the mutation matched the saveAnnAt site');
  assert.equal(violations(blocked).length, 1, 'the "writes blocked" notice (ANN_BLOCKED, no .error)');
  assert.equal(violations("const r=await DATA.write(p,b);\nif(!r.ok) paNotice('Removed from the list','',p);").length, 0, 'a failed WRITE with no error text is not a read');
});

test('SCAN CONTROL (round 4, P1): a notice whose message variable was built from a reply is caught (the Bible photo site as it was)', () => {
  for (const f of ['workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html', 'shared-apps/bible/index.html']) {
    const live = read(f);
    const cut = live.replace("PANet.report(r,()=>paNotice(PHOTO_FAILED+' — '+why,'',UPLOAD_KEY));", "paNotice(PHOTO_FAILED+' — '+why,'',UPLOAD_KEY);");
    assert.notEqual(cut, live, `${f}: the mutation matched the photo site`);
    assert.equal(violations(cut).length, 1, `${f}: the unwrapped photo notice is a violation`);
  }
  assert.equal(violations("const why=(r&&(r.text||r.error))||'x';\npaNotice(T+' — '+why,'',k);").length, 1, 'r.text / r.error through a variable');
  assert.equal(violations("const why=PANote.PHOTO_TXT.noComponent; paNotice(why,'',k);").length, 0, 'a variable built from fixed words is not a reply');
});

test('all three Bible copies: a chapter not read for a network cause keeps its code, is calm, and is read again when back', () => {
  for (const f of ['workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html', 'shared-apps/bible/index.html']) {
    const src = read(f);
    assert.match(src, /ANN_BLOCKED=r\.error; ANN_BLOCKED_CODE=String\(r\.code\|\|''\);/, `${f}: the read's cause is kept`);
    assert.match(src, /if\(ANN_BLOCKED\) return DATA\.LOAD\.failed\(ANN_BLOCKED,annBlocked\(\)\.code\);/, `${f}: the pad gets the network code (calm line)`);
    assert.match(src, /if\(annNetBlocked\(\)&&!PANet\.offline\(\)\) await annReread\(\);/, `${f}: the pad's retry reads the chapter again`);
    assert.match(src, /PANet\.onBack\(\(\)=>\{ if\(annNetBlocked\(\)\) annReread\(\); \}\);/, `${f}: and so does the network's return`);
  }
});

test('every app copy that shows the stationery picture failure keeps it quiet for a network cause', () => {
  const live = read('web/note-format-art.inline.html');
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
