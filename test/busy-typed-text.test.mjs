// F2 of docs/adr/0068 (B2, 2026-12-19: a word typed in the Bible note and the page hidden and shown at once: the reload by
// itself ran and the word never reached the node). PABusy (web/busy.inline.html) said idle while the typed text waited on
// PANote's 200 ms commit debounce. Typed text that is waiting OR whose save is in flight is busy, on every surface that
// holds typed text. The browser proof: test/stale-build-e2e.test.mjs (the Bible note and the Journal, Chromium and WebKit).
// KNOWN LIMITS of the scan below: it finds a typed-text surface by `<textarea` or `contenteditable` in an app page (an
// <input> box is left to PABusy's built-in focused-box check), a debounced save by two patterns, and an app's save in
// flight is pinned per app, not found by a pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const NOTE = fs.readFileSync(path.join(ROOT, 'web', 'note-ui.inline.html'), 'utf8');
const app = (slug, root = 'workspace.example/apps') => fs.readFileSync(path.join(ROOT, root, slug, 'index.html'), 'utf8');

test('PANote (the Journal, the Bible note, Smart Notebook): typed text waiting on the debounce is busy; hidden or leaving commits it', () => {
  assert.match(NOTE, /const onTextInput=\(\)=>\{ clearTimeout\(textTimer\); textTimer=setTimeout\(commitPageHtml,200\); \};/, 'the debounce sets textTimer');
  assert.match(NOTE, /function commitPageHtml\(\)\{\n\s+clearTimeout\(textTimer\); textTimer=0;/, 'a commit (the debounce, a flush, a hide) clears it: 0 = nothing typed waits');
  const watch = /PABusy\.watch\(\(\)=>([^;]*)\);/.exec(NOTE);
  assert.ok(watch, 'PANote registers one busy watcher');
  assert.match(watch[1], /!!textTimer/, 'typed text not yet committed to the notebook is busy');
  assert.match(watch[1], /guard\.state\(\)\.unsaved/, 'and its save, waiting or in flight (dirty || inFlight || failed)');
  assert.match(NOTE, /const onHide=\(\)=>\{ if\(document\.visibilityState==='hidden'\)\{ commitPageHtml\(\); flushDurable\(\); \} \};/, 'hidden: the typed text is committed and sent');
  assert.match(NOTE, /const onPageHide=\(\)=>\{ commitPageHtml\(\); flushDurable\(\); \};/, 'pagehide: the same');
});

// Pages whose typed text waits only for the user's own Save or Send button (no debounce, no autosave): PABusy's built-in
// check (text in the focused box, web/busy.inline.html) is their guard. Reviewed 2026-12-19; a new page with typed text
// must register its own watcher or be read and added here.
const SAVE_BUTTON_ONLY = ['brainstorm', 'calendar', 'church', 'family', 'rise'];
test('scan: every app page with a typed-text surface mounts PANote, tells PABusy when its text is unsaved, or saves only on a button', () => {
  const hasText = (t) => /<textarea|contenteditable/i.test(t), mountsNote = (t) => /PANote\.(fullscreen|panel)\(/.test(t), watches = (t) => /PABusy\.watch\(/.test(t);
  const found = new Set();
  for (const root of ['workspace/apps', 'workspace.example/apps', 'shared-apps']) {
    const dir = path.join(ROOT, root); if (!fs.existsSync(dir)) continue;
    for (const slug of fs.readdirSync(dir)) {
      const f = path.join(dir, slug, 'index.html'); if (!fs.existsSync(f)) continue;
      const t = fs.readFileSync(f, 'utf8'); if (!hasText(t)) continue;
      found.add(slug);
      assert.ok(mountsNote(t) || watches(t) || SAVE_BUTTON_ONLY.includes(slug), `${root}/${slug}: typed text the shell cannot see; a reload by itself would drop it (register PABusy.watch)`);
      if (/setTimeout\(\(\) => \{[^}]*scheduleSave|Timer *= *setTimeout\((save|flush|persist)/.test(t)) assert.ok(watches(t) || mountsNote(t), `${root}/${slug}: a debounced save needs its own watcher (the box may have lost focus)`);
    }
  }
  for (const slug of ['bible', 'productivity-hub', 'sunday-study', 'tasks', ...SAVE_BUTTON_ONLY]) assert.ok(found.has(slug), `R14: the scan saw ${slug}`);
});

test('the save in flight counts too: an app never clears its dirty mark before the write answers without a second watched mark', () => {
  const sn = app('smart-notebook');
  assert.match(sn, /idxDirty=false; idxSaving\+\+;/);
  assert.match(sn, /try\{ why=await idxF\.save\(idx\); \} finally\{ idxSaving--; \}/);
  assert.match(sn, /PABusy\.watch\(\(\)=>idxDirty\|\|idxSaving>0\)/, 'Smart Notebook: its index write, waiting or in flight');
  assert.match(app('notes'), /if\(window\.PABusy\) PABusy\.watch\(indexUnsaved\);/, 'the Journal: its own index write (timer, in flight, failed)');
  assert.match(app('notes'), /const indexUnsaved=\(\)=>!!S\.iTimer\|\|\(S\.iBusy\|\|0\)>0\|\|!!S\.iDirty;/);
  for (const root of ['workspace/apps', 'shared-apps']) assert.match(app('notes', root), /if\(window\.PABusy\) PABusy\.watch\(indexUnsaved\);/, `${root}/notes too`);
  for (const root of ['workspace.example/apps', 'workspace/apps', 'shared-apps']) {
  const hub = app('productivity-hub', root);
  assert.match(hub, /PABusy\.watch\(\(\) => !!noteAutoSave \|\| !!saveTimer \|\| hubSaving > 0\)/, 'Productivity Hub: a typed note on either timer, or its save');
  assert.match(hub, /noteAutoSave = setTimeout\(\(\) => \{\n\s+noteAutoSave = null;/, 'the timer mark clears when it fires');
  assert.match(hub, /saveTimer = setTimeout\(\(\) => \{ saveTimer = null; saveState\(\); \}, 1200\);/);
  assert.match(hub, /hubSaving\+\+;\n\s+let why = '';\n\s+try \{ why = await hubFile\.save\(/);
  }
  for (const root of ['workspace.example/apps', 'workspace/apps']) assert.match(app('tasks', root), /PABusy\.watch\(\(\)=>saving\|\|editingIdx!==null\)/, 'Tasks: an open edit box (kept only on Save) or a save');
  assert.match(app('sunday-study'), /PABusy\.watch\(\(\)=>cur!==null\)/, 'Sunday Study: an open editor');
});
