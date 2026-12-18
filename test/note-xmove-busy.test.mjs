// 正在移到下一天… · The busy flash of a move into the next day goes when the move ends (owner 2026-12-18: it stayed up its
// fixed 2.2 s after the day had opened). The real part (web/note-xmove.inline.html) runs a whole drop on a fake pad whose
// flash has NO timer, so only the part itself can take the flash down. A refusal's own flash must stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { imApplyAdds } from '../lib/page-store.mjs';

const XM = fs.readFileSync(new URL('../web/note-xmove.inline.html', import.meta.url), 'utf8');
const SRC = XM.match(/<script>([\s\S]*?)<\/script>/)[1];

// A pad with one page holding one stroke, the next day painted on the right; edit answers `answer`; flash as note-ui's
// (text set, .on added) minus its timer; lang: PALang showing one side, as web/lang.js rewrites the flash's text.
function rig(answer, lang) {
  const win = {}; if (lang) win.PALang = { t: (s) => s.split(' · ')[lang === 'en' ? 1 : 0] };
  const el = { textContent: '', on: false, classList: { add() { el.on = true; }, remove() { el.on = false; } } };
  const fakeEl = () => ({ className: '', style: {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) });
  vm.runInNewContext(SRC, { window: win, Date, imApplyAdds, setTimeout, clearTimeout, Promise, IM_DEL: 'del', document: { createElement: fakeEl } });
  const X = win.PANoteXMove; X.CFG.selMs = 0;   // the opened day is not waited for (no real pad opens)
  const st = { id: 's1', p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] }, src = { id: 'p0', strokes: [st], images: [] }, NB = { id: 'nb0', pages: [src] };
  const undo = [{ lift: true }], redo = [], log = { opened: 0 };
  const N = { NB, W: 100, H: 140, host: { querySelector: (s) => (s === '.pan-flash' ? el : null) },
    stage: { ...fakeEl(), scrollLeft: 0, scrollTop: 0, appendChild() {}, ownerDocument: { querySelector: () => null } }, ink: fakeEl(),
    spread: { on: () => true, turning: () => false, slotAt: () => ({ kind: 'day', day: 'nbD1', shift: 1.1, ph: 1.4, i: 1 }) },
    page: () => src, curUndo: () => undo, curRedo: () => redo, updateUndo() {}, cloneStroke: (s) => JSON.parse(JSON.stringify(s)),
    nextDayIds: () => ({ entry: 'd1', nb: 'nbD1' }), edgeEdit: async () => answer, holdEdge() {}, flushSave: async () => ({ ok: true }),
    imTombstone() {}, guard: { allowShrink() {} }, rebuildCommitted() {}, redrawPage() {}, scheduleSave() {}, openNext() { log.opened++; },
    flash(m) { el.textContent = win.PALang ? win.PALang.t(m) : m; el.classList.add('on'); } };
  const L = { items: [st], b: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, dx: 1, dy: 0, ghost: { kz: 1 }, cv: fakeEl() };
  const S = { dragLayer: L, sel: [], takeLayer() { S.dragLayer = null; }, clampDrop: () => ({ dx: 0, dy: 0 }), moveItems() {} };
  const x = X.attach(N, S); x.lift();
  return { X, x, el, log };
}
const ended = async (x) => { for (let k = 0; k < 200 && x.busy(); k++) await new Promise((r) => setTimeout(r, 5)); assert.equal(x.busy(), false, 'the move ended'); };

for (const lang of [null, 'en', 'zh']) {
  test(`a move into the next day that succeeds: the busy flash is down once the day opens (${lang || 'both sides'})`, async () => {
    const { x, el, log } = rig({ ok: true }, lang);
    assert.equal(x.drop({ type: 'pointerup', clientX: 500 }), true, 'the drop on the next day\'s page is taken');
    assert.ok(el.on && el.textContent.length, 'the busy flash shows while the move runs');
    await ended(x); await new Promise((r) => setTimeout(r, 0));
    assert.equal(log.opened, 1, 'that day opened');
    assert.equal(el.on, false, `the busy flash is down at once (was "${el.textContent}")`);
  });
}
test('a refused move: its own flash (offline) stays up; only the busy text is ever taken down', async () => {
  const { X, x, el, log } = rig({ ok: false, code: 'network' });
  x.drop({ type: 'pointerup', clientX: 500 }); await ended(x);
  assert.equal(log.opened, 0, 'nothing opened');
  assert.equal(el.textContent, X.TXT.offline); assert.equal(el.on, true, 'the refusal stays on screen for its time');
});
