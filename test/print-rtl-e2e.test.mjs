// The print renderer's lineRuns (web/note-ui.inline.html) on REAL right-to-left text, laid out by the browser
// (nightly review 2026-12-16). A run the browser wraps over lines is cut one piece per line; each piece's box must span
// every character of its line. For Hebrew and Arabic the later characters sit further LEFT, and the box used to grow
// only rightward: it kept the first character's box, and the screen picture squeezed the whole line into it.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, chromium } from './helpers-note-link.mjs';
import { ENGINE as NOTE_UI, stripComments } from './helpers-app.mjs';

const LINE_RUNS = /function lineRuns\(n,at,word\)\{[\s\S]*?return out; \}/.exec(stripComments(NOTE_UI))[0];
let browser;
before(async () => { if (!skip) browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); });

// One run with no spaces, in a box narrow enough that the browser wraps it over several lines.
const CASES = [['Hebrew', 'rtl', 'שלוםעולםשלוםעולםשלוםעולםשלוםעולם'], ['Arabic', 'rtl', 'مرحبابالعالممرحبابالعالممرحبابالعالم'],
  ['CONTROL Latin', 'ltr', 'wrappedlatinwordwithoutanyspacesatallhere']];
for (const [name, dir, word] of CASES) {
  test(`${name}: each wrapped piece's box spans all of its line's characters`, { skip, timeout: 60000 }, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><meta charset="utf-8"><div id="t" dir="${dir}" style="width:90px;font:18px serif;word-break:break-all">${word}</div>`);
      const out = await page.evaluate((src) => {
        const lineRuns = new Function(`${src}; return lineRuns;`)();
        const n = document.getElementById('t').firstChild, r = document.createRange();
        let at = 0;   // the pieces come in text order and cover the run: each starts where the last ended
        return lineRuns(n, 0, n.nodeValue).map(([txt, b]) => {
          // The truth: the union of the boxes the browser gives this piece's characters.
          const start = at; at += txt.length; let left = Infinity, right = -Infinity;
          for (let i = start; i < start + txt.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); for (const c of r.getClientRects()) if (c.width > 0 && Math.abs(c.top - b.top) < c.height / 2) { left = Math.min(left, c.left); right = Math.max(right, c.right); } }
          return { txt, left: b.left, right: b.right, width: b.width, uLeft: left, uRight: right };
        });
      }, LINE_RUNS);
      assert.ok(out.length >= 2, `${name}: the browser wrapped the run (${out.length} pieces)`);
      for (const p of out) {
        assert.ok(Math.abs(p.left - p.uLeft) < 1 && Math.abs(p.right - p.uRight) < 1, `${p.txt}: box ${p.left}..${p.right}, characters ${p.uLeft}..${p.uRight}`);
        // Wider than up to 3 of its characters, and never asked to be wider than the line it holds: a wrapped run's
        // last line can be 1 to 3 characters, and such a piece is exactly as wide as they are.
        const chars = Math.min(3, p.txt.length - 1);
        assert.ok(p.width > chars * (p.uRight - p.uLeft) / p.txt.length, `${p.txt}: wider than ${chars} of its ${p.txt.length} characters`);
      }
      console.log(`# ${process.env.PA_E2E_ENGINE || 'chromium'} ${name}: ${out.length} pieces, widths ${out.map((p) => Math.round(p.width)).join(', ')}`);
    } finally { await page.close(); }
  });
}
