// An app page's background work stops when the page leaves (owner iPad 2026-12-13). The shell HOLDS a leaving app's
// iframe (web/app-frame.js) until it has been quiet for 500 ms, up to 20 s, and that iframe still reads
// document.visibilityState 'visible'. The Journal's idle fill gated on visibilityState alone, so it kept reading the
// whole journal after the Bible was opened, and each read restarted the shell's quiet timer. The gate is
// PALeave.away() (web/leave.inline.html): leaving OR hidden.
// This scans every app page source and every component inlined into app pages for a bare visibility read. Known
// limits (a line scan, not a parser): a read split over lines, or reached through an alias, is not seen; the
// allowlist below names each remaining read and why it is not a background loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const READ = /document\.visibilityState|document\.hidden\b/;
// file (relative) → the line's pattern, and why it is not idle work that outlives a leave.
const ALLOWED = [
  [/apps\/productivity-hub\/index\.html$/, /if \(!document\.hidden && pomoRunning\) pomoTick\(\);/, 'inside its visibilitychange handler: one catch-up tick on return, no loop'],
  [/web\/chat-ui\.inline\.html$/, /if\(document\.visibilityState==='hidden'\) return;/, 'onWake: one list refresh per focus/visibilitychange, no loop'],
  [/web\/leave\.inline\.html$/, /away: function \(\) \{ return leaving \|\| /, 'the gate itself'],
  [/web\/note-ui\.inline\.html$/, /const onHide=\(\)=>\{ if\(document\.visibilityState==='hidden'\)\{ commitPageHtml\(\); flushDurable\(\); \} \};/, 'saves on hide, no loop'],
  [/web\/note-spread-press\.inline\.html$/, /const hid=\(\)=>\{ if\(document\.visibilityState==='hidden'\) lift\(true\); \};/, 'its visibilitychange handler: ends the facing-page stroke once on hide, no loop'],
  [/web\/note-scroll\.inline\.html$/, /const onHide=\(\)=>\{ if\(document\.visibilityState!=='hidden'\) return;/, 'resets the touch state on hide, no loop'],
  [/web\/pencil-log\.inline\.html$/, /vs:'visibilityState'|o\.vs=document\.visibilityState; \}/, 'the log legend\'s label, and the log recording the event'],
];
function sources() {
  const out = [];
  for (const root of ['workspace/apps', 'workspace.example/apps', 'shared-apps']) {
    const d = path.join(ROOT, root); if (!fs.existsSync(d)) continue;
    for (const slug of fs.readdirSync(d)) { const f = path.join(d, slug, 'index.html'); if (fs.existsSync(f)) out.push(path.join(root, slug, 'index.html')); }
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'web'))) if (f.endsWith('.inline.html')) out.push(path.join('web', f));
  return out;
}
// The lines of `text` that read the page's visibility as a gate with no PALeave and no listener registration on them.
function bareGates(rel, text) {
  return text.split('\n').map((line, i) => [i + 1, line]).filter(([, line]) => {
    const code = line.trim();
    if (code.startsWith('//') || !READ.test(code)) return false;
    if (/PALeave/.test(code) || /addEventListener\(\s*'visibilitychange'/.test(code) || /listenG\(document,'visibilitychange'/.test(code)) return false;
    return !ALLOWED.some(([file, pat]) => file.test(rel) && pat.test(code));
  }).map(([n, line]) => `${rel}:${n}: ${line.trim().slice(0, 120)}`);
}

test('CONTROL: the scan catches the Journal\'s old bare gate, and passes the PALeave one', () => {
  assert.equal(bareGates('workspace/apps/notes/index.html', "  if(!VISITS||fillBusy||document.visibilityState==='hidden') return;").length, 1);
  assert.equal(bareGates('workspace/apps/notes/index.html', "const paAway=()=>window.PALeave&&PALeave.away?PALeave.away():document.visibilityState==='hidden';").length, 0);
});

test('no app page or app component gates background work on visibility alone (use PALeave.away)', () => {
  const files = sources();
  assert.ok(files.length > 30, `the scan sees the app sources (${files.length})`);
  const bad = files.flatMap((rel) => bareGates(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  assert.deepEqual(bad, []);
});

test('the Journal: fill and read-ahead stop on PALeave.away, the leave clears the fill timer, fill and previews share local-first display reads', () => {
  const src = fs.readFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', 'index.html'), 'utf8');
  assert.match(src, /function readAhead\(\)\{\n  if\(paAway\(\)\) return;/);
  assert.match(src, /if\(!VISITS\|\|fillBusy\|\|paAway\(\)\) return;/);
  assert.match(src, /window\.addEventListener\('pagehide',\(\)=>\{ clearTimeout\(fillT\); fillT=0; flushAll\(\); \}\);/);
  const reader = src.slice(src.indexOf('function readDisplayCopy(id)'), src.indexOf('async function previewCopy(id)'));
  assert.match(reader, /Promise\.race\(\[paLoad\(entryPath\(id\),'local'\),timeout\]/);
  assert.match(src, /readDisplayCopy\(e\.id\)\.then\(m=>\{ if\(paAway\(\)\) return 'away'/, 'the idle fill');
  assert.match(src, /decodeEntry\(await readDisplayCopy\(id\)\)/, 'the thumbnail reader');
  assert.match(src, /fresh:fresh===true\|\|fresh==='local',local:fresh==='local'/);
});
