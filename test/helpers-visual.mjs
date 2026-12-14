// 浮层不出界 · Overlays fit the screen — a shared visual check for real-browser suites (R6).
// fitProblems(page) lists, for every VISIBLE first-use tip, pop-up menu, popover, sheet or open dialog:
//   - a box not fully inside the viewport (clientWidth: a desktop scrollbar is not room);
//   - text cut short: an element inside it whose scrollWidth exceeds its clientWidth while it hides the
//     overflow, or that sets text-overflow: ellipsis and overflows;
//   - a stray bar: a thin (< 12px), tall (> 60px) visible element hanging right under a tip.
// An empty list is the pass. assertFits(page, label) fails with the whole list. Owner 2026-11-27: the home
// language tip ran off the right edge on a 2000px desktop.
import assert from 'node:assert/strict';

export const OVERLAY_SEL = '.pat-tip,[role=menu],.cmenu-pop,.popover,.sheet,[role=dialog],dialog[open]';

export function fitProblems(page, sel = OVERLAY_SEL) {
  return page.evaluate((sel) => {
    const out = [], W = document.documentElement.clientWidth, H = window.innerHeight;
    const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0; };
    const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '');
    for (const o of document.querySelectorAll(sel)) {
      if (!vis(o)) continue;
      const r = o.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > W + 0.5 || r.bottom > H + 0.5)
        out.push(`${name(o)} outside the ${W}x${H} viewport: ${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)}`);
      for (const e of [o, ...o.querySelectorAll('*')]) {
        if (!vis(e) || !e.textContent.trim()) continue;
        const cs = getComputedStyle(e), over = e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0;
        if (over && (cs.textOverflow === 'ellipsis' || /hidden|clip/.test(cs.overflowX)))
          out.push(`${name(e)} text cut: scrollWidth ${e.scrollWidth} > clientWidth ${e.clientWidth} ("${e.textContent.trim().slice(0, 60)}")`);
      }
      if (o.classList.contains('pat-tip')) {
        for (const x of [r.left + 10, (r.left + r.right) / 2, r.right - 10]) {
          for (const e of document.elementsFromPoint(Math.min(W - 1, Math.max(0, x)), Math.min(H - 1, r.bottom + 4))) {
            const b = e.getBoundingClientRect();
            if (e !== document.documentElement && e !== document.body && b.width < 12 && b.height > 60 && b.top >= r.bottom - 2)
              out.push(`stray bar under the tip: ${name(e)} ${Math.round(b.width)}x${Math.round(b.height)}`);
          }
        }
      }
    }
    return [...new Set(out)];
  }, sel);
}

export async function assertFits(page, label, sel) {
  assert.deepEqual(await fitProblems(page, sel), [], `${label}: overlays fit the screen`);
}

// 提示不挡字 · A tip covers no other text and no control (owner iPhone v5.68.12: the camera tip sat on the demo's privacy
// line). tipCovers(page) lists, for every VISIBLE first-use tip, each visible line of text (measured per text node, by
// its line boxes, cut to its clipping ancestors) and each visible control it overlaps by more than 1px, outside the tip itself. An empty list is the pass.
export const TIP_CTRL_SEL = 'button,a[href],input,select,textarea,summary,[role=button]';   // = CTRL_SEL in web/tips.inline.html
export function tipCovers(page) {
  return page.evaluate((ctrlSel) => {
    const out = [], H = window.innerHeight, W = document.documentElement.clientWidth;
    const shown = (e) => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || n.hidden || n.inert) return false; } return true; };
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const on = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < H && r.left < W;
    const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '');
    // Only what the user can see: cut to every clipping ancestor (text scrolled under the home header is clipped by
    // #emptyState, which getClientRects does not apply). A position:fixed element escapes its ancestors' clip.
    const meet = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
    const box = (e) => { if (!e || e === document.documentElement || e === document.body) return null;
      const cs = getComputedStyle(e), up = cs.position === 'fixed' ? null : box(e.parentElement);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') return up;
      const b = e.getBoundingClientRect(), L = b.left + e.clientLeft, T = b.top + e.clientTop, mine = { left: L, top: T, right: L + e.clientWidth, bottom: T + e.clientHeight };
      return up ? meet(up, mine) : mine; };
    const cut = (r, e, inside) => { const c = inside ? box(e) : getComputedStyle(e).position === 'fixed' ? null : box(e.parentElement); if (!c) return r;
      const m = meet(r, c); return { ...m, width: Math.max(0, m.right - m.left), height: Math.max(0, m.bottom - m.top) }; };
    for (const tip of document.querySelectorAll('.pat-tip')) {
      if (!shown(tip)) continue;
      const t = tip.getBoundingClientRect(), id = tip.dataset.tip;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.nodeValue.trim() || tip.contains(n) || !shown(n.parentElement)) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        for (const q of rg.getClientRects()) { const r = cut(q, n.parentElement, true); if (on(r) && over(r, t)) { out.push(`${id} covers text in ${name(n.parentElement)}: "${n.nodeValue.trim().slice(0, 40)}"`); break; } }
      }
      for (const c of document.querySelectorAll(ctrlSel)) {
        const r = cut(c.getBoundingClientRect(), c, false);
        if (!tip.contains(c) && on(r) && shown(c) && over(r, t)) out.push(`${id} covers control ${name(c)}`);
      }
    }
    return [...new Set(out)];
  }, TIP_CTRL_SEL);
}
