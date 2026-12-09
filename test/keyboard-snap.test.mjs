// The shell must not scroll away from a box the user just tapped · 不要把刚点的输入框滚走
//
// visualViewport fires `resize` when the keyboard OPENS as well as when it closes. Apps live in an
// iframe, so the shell's activeElement is the IFRAME (verified in a real browser), which passed the
// old `not INPUT, not TEXTAREA` guard — and the handler scrolled to 0,0 while a keyboard opened.
// NOTE: this was believed to be the cause of "the keyboard covers the composer until I type". It
// was not — the symptom was unchanged on device after v3.6.2. The gate stays because scrolling
// while the keyboard is up is never wanted; these tests pin that decision, not a bug fix.
//
// These tests RUN the shipped handler against a stubbed window, because the thing being pinned is
// a decision — scroll or not — under specific viewport states, not a spelling.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readShell } from '../lib/shellhtml.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL = readShell(ROOT);

// The handler as it existed before this fix, verbatim — the CONTROL arm.
const ORIGINAL = `(function(){
  const snap=()=>{ const t=document.activeElement?.tagName; if(t!=='INPUT'&&t!=='TEXTAREA') window.scrollTo(0,0); };
  window.visualViewport?.addEventListener('resize', ()=>setTimeout(snap,60));
  document.addEventListener('focusout', ()=>setTimeout(snap,60));
})();`;

const shipped = () => {
  const m = /\(function\(\)\{\n  \/\/ The visual viewport shrinks[\s\S]*?\n\}\)\(\);/.exec(SHELL);
  assert.ok(m, 'the shipped snap handler must be findable');
  return m[0];
};

// Run a handler source against a stubbed page and fire one viewport event. Returns how many times
// it scrolled. `innerHeight` vs `vvHeight` is the keyboard: a big gap means it is up.
// Every listener is kept (the shipped block registers more than one per event) and all of them run.
// `frames` are the app iframes the shell would tell about the keyboard: each records what it was posted.
function runHandler(src, { innerHeight, vvHeight, vvTop = 0, scrollY = 0, activeTag, event = 'resize', frames = [] }) {
  let scrolls = 0;
  const handlers = {};
  const on = (k, f) => { (handlers[k] = handlers[k] || []).push(f); };
  const vv = { height: vvHeight, offsetTop: vvTop, pageTop: vvTop, addEventListener: (e, f) => on('vv:' + e, f) };
  const win = { innerHeight, scrollY, visualViewport: vv, scrollTo: () => { scrolls += 1; }, addEventListener: (e, f) => on('win:' + e, f) };
  const doc = { activeElement: { tagName: activeTag }, addEventListener: (e, f) => on('doc:' + e, f), querySelectorAll: () => frames };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'setTimeout', src)(win, doc, (f) => f());
  const fire = event === 'resize' ? handlers['vv:resize'] : handlers['doc:focusout'];
  assert.ok(fire && fire.length, `the handler registered for ${event}`);
  for (const f of fire) f();
  return scrolls;
}
const scrollsWhen = (src, o) => runHandler(src, o);
// An app iframe whose bottom edge sits at `bottom` (layout px) and that records each {pa:'kb'} posted to it.
const frameAt = (bottom) => { const got = []; return { got, getBoundingClientRect: () => ({ bottom }),
  contentWindow: { postMessage: (m, origin) => { got.push({ m, origin }); } } }; };

const IPHONE = 844;               // layout viewport, keyboard or not
const KB_UP = 844 - 336;          // a typical iPhone software keyboard
const KB_DOWN = 844;

test('CONTROL: the original handler really did scroll away from a box inside an app', () => {
  // If this stops scrolling, the fix below is being measured against nothing.
  assert.equal(scrollsWhen(ORIGINAL, { innerHeight: IPHONE, vvHeight: KB_UP, activeTag: 'IFRAME' }), 1,
    'keyboard opening for a box inside an app -> scrollTo(0,0) -> the box is hidden again');
});

test('the keyboard opening for a box inside an app no longer scrolls', () => {
  assert.equal(scrollsWhen(shipped(), { innerHeight: IPHONE, vvHeight: KB_UP, activeTag: 'IFRAME' }), 0);
});

test('the reason the handler exists still works: it snaps back once the keyboard CLOSES', () => {
  // WebKit can leave the page panned after the keyboard goes away, showing a black band. That fix
  // must survive, or this change trades one iOS bug for an older one.
  assert.equal(scrollsWhen(shipped(), { innerHeight: IPHONE, vvHeight: KB_DOWN, activeTag: 'IFRAME' }), 1,
    'keyboard gone, focus left behind in the iframe -> snap back');
  assert.equal(scrollsWhen(shipped(), { innerHeight: IPHONE, vvHeight: KB_DOWN, activeTag: 'BODY', event: 'focusout' }), 1,
    'focus leaving an input with the keyboard down -> snap back');
});

test('a box in the shell itself is still never scrolled away from', () => {
  // The original guard, preserved: the shell's own inputs were never the problem.
  for (const tag of ['INPUT', 'TEXTAREA']) {
    assert.equal(scrollsWhen(shipped(), { innerHeight: IPHONE, vvHeight: KB_DOWN, activeTag: tag }), 0, tag);
  }
});

test('small viewport changes do not count as a keyboard', () => {
  // Safari's collapsing toolbar and an iPad hardware keyboard's shortcut bar shrink the visual
  // viewport too, by well under 100px. Treating those as "keyboard open" would switch the
  // black-band fix off for no reason.
  assert.equal(scrollsWhen(shipped(), { innerHeight: IPHONE, vvHeight: IPHONE - 60, activeTag: 'IFRAME' }), 1,
    'a 60px toolbar change still snaps back');
});

// ── The shell tells each app frame how much of it the keyboard covers (PAKeyboard) ──
// Watched in the iOS 27.2 Simulator (iPad Pro 11", 2026-12-08): keyboard up, the shell's visualViewport
// went 1078 -> 738 while the Journal frame's own stayed 1050 -> 1050, and the shell could not scroll, so
// a caret on a low line stayed under the keyboard. These pin the numbers the frame is told; the lift
// itself (web/note-ui.inline.html revealCaret) was proved on the Simulator, see docs in that file.
const IPAD_IH = 1078, IPAD_KB_UP = 738;
test('keyboard up: a frame reaching the bottom is told the covered height', () => {
  const fr = frameAt(IPAD_IH);
  runHandler(shipped(), { innerHeight: IPAD_IH, vvHeight: IPAD_KB_UP, activeTag: 'IFRAME', frames: [fr] });
  assert.deepEqual(fr.got.map((g) => g.m), [{ pa: 'kb', inset: IPAD_IH - IPAD_KB_UP, cover: IPAD_IH - IPAD_KB_UP }]);
});
test('a panned visual viewport counts: the inset is measured to its bottom, not to the layout bottom', () => {
  const fr = frameAt(IPAD_IH);
  runHandler(shipped(), { innerHeight: IPAD_IH, vvHeight: IPAD_KB_UP, vvTop: 100, activeTag: 'IFRAME', frames: [fr] });
  assert.equal(fr.got[0].m.inset, IPAD_IH - (IPAD_KB_UP + 100));
});
test('keyboard down, or only a toolbar change: the frame is told 0, so a lift is undone', () => {
  for (const vvHeight of [IPAD_IH, IPAD_IH - 60]) {
    const fr = frameAt(IPAD_IH);
    runHandler(shipped(), { innerHeight: IPAD_IH, vvHeight, activeTag: 'IFRAME', frames: [fr] });
    assert.deepEqual(fr.got.map((g) => g.m), [{ pa: 'kb', inset: 0, cover: IPAD_IH - vvHeight }], `vv ${vvHeight}`);   // the band is still told (the minimized bar), as cover
  }
});
test('a frame that ends above the keyboard is told 0, never a negative inset', () => {
  const fr = frameAt(500);
  runHandler(shipped(), { innerHeight: IPAD_IH, vvHeight: IPAD_KB_UP, activeTag: 'IFRAME', frames: [fr] });
  assert.equal(fr.got[0].m.inset, 0);
});
test('iOS scrolled the shell to reveal the tap: the inset is still the frame part under the keyboard', () => {
  // Watched in the Simulator: tapping a line the keyboard would cover, iOS shrank innerHeight to 921, scrolled the
  // shell 157 and moved the frame to -157..921. On screen the keyboard edge is at 738, i.e. frame y 895: 183 covered.
  const fr = frameAt(921);
  runHandler(shipped(), { innerHeight: 921, vvHeight: IPAD_KB_UP, vvTop: 157, scrollY: 157, activeTag: 'IFRAME', frames: [fr] });
  assert.equal(fr.got[0].m.inset, 1078 - (157 + IPAD_KB_UP));
});
test('the shell\'s own scroll (iOS revealing the tap) resends the inset', () => {
  const src = shipped();
  assert.match(src, /window\.addEventListener\('scroll', sendKb/, 'iOS scrolls the shell after the viewport resize: without this the frame keeps a stale inset');
});
