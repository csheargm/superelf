// PAKeyboard (web/keyboard-inset.inline.html): what an app frame believes the iOS keyboard covers.
// The frame cannot see the keyboard itself (watched in the iOS Simulator, 2026-12-08: its own
// visualViewport never shrank), so the ONLY source is the shell's {pa:'kb',inset}. These run the shipped
// script against a stubbed window. What only the Simulator proved, and is not pinned here: that the
// Journal's stage scroll then puts the caret line above the keyboard and the floating toolbar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'web', 'keyboard-inset.inline.html'), 'utf8');
const script = () => { const m = /<script>([\s\S]*?)<\/script>/.exec(SRC); assert.ok(m, 'the component has one script'); return m[1]; };

function boot() {
  const parent = { name: 'shell' }, events = [];
  let onMessage = null;
  const win = {
    addEventListener: (e, f) => { if (e === 'message') onMessage = f; },
    dispatchEvent: (ev) => { events.push(ev.detail.inset); return true; },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init.detail; } }
  // eslint-disable-next-line no-new-func
  const kb = new Function('parent', 'addEventListener', 'dispatchEvent', 'CustomEvent', `var PAKeyboard; ${script()}; return PAKeyboard;`)(
    parent, win.addEventListener, win.dispatchEvent, CustomEvent);
  const post = (data, source = parent) => onMessage({ data, source });
  return { kb, post, events, parent };
}

test('starts at 0 and takes the shell\'s inset, announcing each change once', () => {
  const { kb, post, events } = boot();
  assert.equal(kb.inset(), 0);
  post({ pa: 'kb', inset: 340 });
  post({ pa: 'kb', inset: 340 });          // the same value again: no second event
  assert.equal(kb.inset(), 340);
  post({ pa: 'kb', inset: 0 });
  assert.deepEqual(events, [340, 0]);
});

test('only the shell (the parent) is believed', () => {
  const { kb, post } = boot();
  post({ pa: 'kb', inset: 340 }, { name: 'some other frame' });
  assert.equal(kb.inset(), 0);
});

test('fails closed on junk: negative, NaN and absurd values', () => {
  const { kb, post } = boot();
  for (const bad of [-5, 'x', null, Infinity]) { post({ pa: 'kb', inset: bad }); assert.equal(kb.inset(), 0, String(bad)); }
  post({ pa: 'kb', inset: 1e9 });
  assert.ok(kb.inset() <= 4000, 'capped');
});

test('wired: PANote carries the marker and web.mjs inlines the component for it', () => {
  const note = fs.readFileSync(path.join(ROOT, 'web', 'note-ui.inline.html'), 'utf8');
  const web = fs.readFileSync(path.join(ROOT, 'web.mjs'), 'utf8');
  assert.ok(note.includes('<!--PA_KEYBOARD_UI-->'), 'note-ui carries the marker');
  assert.match(web, /marker: '<!--PA_KEYBOARD_UI-->', file: 'keyboard-inset\.inline\.html'/);
  assert.ok(note.includes("addEventListener('pa-keyboard'"), 'PANote listens for the inset');
});

test('cover(): the minimized keyboard bar band is reported even when the keyboard counts as closed (inset 0)', () => {
  const { kb, post } = boot();
  post({ pa: 'kb', inset: 0, cover: 68 });
  assert.equal(kb.inset(), 0);
  assert.equal(kb.cover(), 68);
  post({ pa: 'kb', inset: 300, cover: 300 });
  assert.equal(kb.cover(), 300);
  post({ pa: 'kb', inset: 0, cover: 0 });
  assert.equal(kb.cover(), 0, 'no stale band after the bar goes away');
  post({ pa: 'kb', inset: 0, cover: 'x' });
  assert.equal(kb.cover(), 0, 'a bogus value is 0');
});

test('the minimized keyboard bar (cover alone, inset 0) is announced, so the floating toolbar moves off it (nightly 2026-12-09)', () => {
  const { kb, post, events } = boot();
  post({ pa: 'kb', inset: 0, cover: 68 });
  assert.equal(kb.inset(), 0); assert.equal(kb.cover(), 68);
  assert.equal(events.length, 1, 'a cover change with the same inset still fires pa-keyboard');
  post({ pa: 'kb', inset: 0, cover: 68 });
  assert.equal(events.length, 1, 'the same pair again: no second event');
  post({ pa: 'kb', inset: 0, cover: 0 });
  assert.equal(events.length, 2, 'the bar going away is announced too'); assert.equal(kb.cover(), 0);
  const float = fs.readFileSync(path.join(ROOT, 'web', 'note-float.inline.html'), 'utf8');
  assert.doesNotMatch(float, /PAKeyboard\.inset\(\)/, 'the toolbar and its popovers place by cover(), never by inset() alone');
  assert.equal((float.match(/PAKeyboard\.cover\(\)/g) || []).length, 2, 'room() and nearBar()');
});
