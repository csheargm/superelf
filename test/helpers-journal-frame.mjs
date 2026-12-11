// The Journal's frame in a demo guest's shell, for the print suites · 演示访客的日记页框
// Found by what it runs, not by its URL: the srcdoc route of web/sw-client.js swFrameLoad leaves no '/notes/' in any
// frame URL, so a URL match misses it (nightly review 2026-12-11: print-demo-guest matched the URL only). On the macOS
// CI runner a cold demo guest's first open did not take: 60 s later the shell was on its home with no app frame at all
// (CI run 48720578926: #fr had no src, #frame not shown). A user taps the app again; so does this, every REOPEN_MS, up
// to a wall-clock FRAME_MS. A longer wait alone did not help (run 48708911877 missed 30 s, run 48720578926 missed
// 60 s). Both values guessed; a pass is not slowed.
export const FRAME_MS = 60000, REOPEN_MS = 10000;
const isJournal = (f) => f.evaluate(() => typeof window.PANoteBook !== 'undefined' || !!document.querySelector('.pan-ink')).catch(() => false);   // a frame mid-navigation answers nothing: not it yet
export async function journalFrame(page, reopen = null) {
  for (let end = Date.now() + FRAME_MS, next = Date.now() + REOPEN_MS; Date.now() < end;) {
    for (const f of page.frames()) if (f !== page.mainFrame() && await isJournal(f)) return f;
    if (reopen && Date.now() > next) { next = Date.now() + REOPEN_MS; await reopen(); }
    await page.waitForTimeout(50); }
  return null;
}
// Open the Journal again when the shell shows no app frame (the cold open that did not take).
export const reopenJournal = (page) => () => page.evaluate(() => { if (!document.querySelector('#fr[src], #fr[data-app]')) openApp(UID, 'notes', 'Journal'); })   // eslint-disable-line no-undef -- the shell's own globals
  .catch(() => { /* the shell is mid-reload: the next round opens it */ });
