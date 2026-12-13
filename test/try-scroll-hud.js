// On-screen counter for test/try-scroll-node.mjs (TRY_HUD=1). Not shipped: the throwaway node pastes it into its own copy
// of the Journal. Every frame it reads where each page in view stands on screen and reports two things:
// A frame in which the page and scrollTop moved by the same amount, with no scrollTop write, is the browser's own
// scrolling and is never reported.
//   rest shift   the view stood still (no finger down, three still frames) and then a page moved by itself;
//   moving jump  with no finger down, a page moved further in one frame than the speed of the frame before explains,
//                or left the column.
// Each report names the scrollTop writes of that frame (who wrote, from, to), and goes to LOG_URL when one is given.
(function () {
  const REST_PX = 0.5, STILL_FRAMES = 3;   // a frame counts as still under half a pixel; guessed, a whole pixel is the app's own rounding
  const JUMP_PX = 300, FRAME_MS = 50;      // a jump: 300 px beyond the last frame's speed, judged only on frames under 50 ms (a late frame hides real travel); guessed
  addEventListener('DOMContentLoaded', () => {
    const hud = document.createElement('div');
    hud.style.cssText = 'position:fixed;left:4px;bottom:70px;z-index:2147483647;background:rgba(0,0,0,.85);color:#0f0;font:11px/1.3 monospace;padding:4px 6px;pointer-events:none;white-space:pre';
    document.body.appendChild(hud);
    let frames = 0, rest = 0, restMax = 0, jumps = 0, jumpMax = 0, gone = 0, touching = false, still = 0, prev = null, prevV = 0, writes = [], wrapped = null;
    const lines = [];
    let worst = '';
    const show = () => { hud.textContent = `frames ${frames} | rest shifts >1px: ${rest} (max ${Math.round(restMax)}) | moving jumps: ${jumps} (max ${Math.round(jumpMax)}) | gone: ${gone}\nworst: ${worst}\n` + lines.slice(-4).join('\n'); };
    const say = (kind, px, extra) => { const l = `${kind} ${px.toFixed(1)}px ${(document.querySelector('.pan-lbl') || {}).textContent || ''} ${extra}`; lines.push(l); show();
      if (window.TRY_LOG_URL) fetch(window.TRY_LOG_URL, { method: 'POST', mode: 'no-cors', body: `${Math.round(performance.now())} ${l}` }).catch(() => { /* the log server is optional: the line is on screen */ }); };
    const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    const wrap = (st) => { wrapped = st;
      Object.defineProperty(st, 'scrollTop', { configurable: true, get() { return d.get.call(this); },
        set(v) { const from = d.get.call(this); d.set.call(this, v); const who = String(new Error().stack || '').split('\n').slice(1, 4).map((s) => s.split('@')[0].trim().replace(/^at /, '').split(' ')[0]).join('<');
          writes.push(`${who}:${Math.round(from)}>${Math.round(d.get.call(this))}`); } }); };
    addEventListener('touchstart', () => { touching = true; }, { capture: true, passive: true });
    for (const ev of ['touchend', 'touchcancel']) addEventListener(ev, (e) => { touching = e.touches.length > 0; }, { capture: true, passive: true });
    let last = performance.now();
    const tick = (now) => { requestAnimationFrame(tick); const st = document.querySelector('.pans-on .pan-stage'); if (!st) { prev = null; return; }
      if (wrapped !== st) wrap(st);
      const sr = st.getBoundingClientRect(), cur = {}, top = d.get.call(st); let mid = null, best = 1e9;
      for (const c of document.querySelectorAll('canvas.pans-pg')) { const r = c.getBoundingClientRect(); if (r.bottom <= sr.top || r.top >= sr.bottom) continue;
        cur[c.dataset.key] = r.top; const m = Math.abs((r.top + r.bottom) / 2 - (sr.top + sr.bottom) / 2); if (m < best) { best = m; mid = c.dataset.key; } }
      const dt = now - last; last = now; frames++;
      if (prev && prev.mid) { const w = writes.join(' ');
        if (!(prev.mid in cur)) { const exists = [...document.querySelectorAll('canvas.pans-pg')].some((c) => c.dataset.key === prev.mid);
          if (exists && !w) { /* scrolled out of view in one frame with no write: the browser's own scrolling */ }
          else if (still >= STILL_FRAMES && !touching) { gone++; say(exists ? 'REST-OUT-OF-VIEW' : 'REST-GONE', 0, w); }
          else if (!exists) { gone++; say('MOVING-GONE', 0, w); } still = 0; prevV = 0; }
        else { const d = cur[prev.mid] - prev.tops[prev.mid];
          // The browser's own scrolling (a finger, its momentum) moves the page and scrollTop by the same amount; anything else is the app.
          const own = !w && Math.abs(d + (top - prev.top)) < 2;
          if (own) { /* not the app: nothing to report */ }
          else if (still >= STILL_FRAMES && !touching && Math.abs(d) > 1) { rest++; restMax = Math.max(restMax, Math.abs(d)); say('REST', d, w); }
          else if (!touching && dt < FRAME_MS && Math.abs(d - prevV * dt) > JUMP_PX) { const j = Math.abs(d - prevV * dt); jumps++; say('JUMP', d - prevV * dt, `d=${d.toFixed(0)} v=${(prevV * dt).toFixed(0)} dt=${dt.toFixed(0)} ${w}`); if (j > jumpMax) { jumpMax = j; worst = lines[lines.length - 1]; } }
          still = Math.abs(d) < REST_PX ? still + 1 : 0; prevV = d / Math.max(dt, 1); } }
      writes = []; prev = { mid, tops: cur, top }; if (frames % 30 === 0) show(); };
    requestAnimationFrame(tick); show();
  });
})();
