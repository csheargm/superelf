// 对话指针只写入自己的章 · A verse's conversation pointer (the Bible's chatData.setConvoId, called by PAChat when the node
// names a turn's thread) is written only into the chapter it belongs to. Review 2026-12-17 of the nightly fix that made
// saveAnn refuse for the whole notes read: setConvoId put the pointer in ANN BEFORE it asked saveAnn, so a pointer
// refused while a chapter with NO notes file was being read stayed in memory (an absent read replaces nothing) and that
// chapter's next save wrote it. The earlier test seeded a notes file, whose read replaces ANN.chat, and missed it.
// The real page source of each copy on the real harness (helpers-app: a real server behind the app's relay).
// R11 searched: "setConvoId", "ANN.chat[k]=id", "scopeAt" in test/ (app-load, chat-scope-binding, note-summary-hosts and
// bible-first-e2e cover the null key, a failed write, the summary scope and the seeded-file window; none this case).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startHarness, runApp, until } from './helpers-app.mjs';

const EXPORTS = ['chatData', 'loadAnn', 'get ANN(){return ANN}', 'get loading(){return ANN_LOADING}', 'get booted(){return _booted}', 'setCh:(b,c)=>{bookIdx=b;chapter=c;}'];
async function page(app) {
  const h = await startHarness('bible');
  const A = runApp(app, h.relay, EXPORTS, { clampTimers: true });
  await until(() => A.booted, 'the app finished its own boot chapter load');
  return { h, A };
}

for (const app of ['bible (template)', 'bible (live)']) {
  test(`${app}: a pointer that arrives while a chapter with no notes file is read is refused and never reaches that chapter's file`, async () => {
    const { h, A } = await page(app);
    try {
      const rel = 'notes/43-4.json';   // John 4: no notes file on the node
      A.setCh(42, 4); const read = A.loadAnn();
      assert.equal(A.loading, true, 'CONTROL: the notes read is in flight');
      const r = await A.chatData.setConvoId('v5', 'thread-of-john-3');
      assert.equal(r.ok, false, 'refused while the notes load'); assert.ok(A.noticeOn(), 'and the reader is told');
      assert.equal((A.ANN.chat || {}).v5, undefined, 'the pointer is not left in memory');
      assert.equal(await read, true); assert.equal(A.loading, false, 'CONTROL: the read ended (absent: no file)');
      assert.equal(fs.existsSync(h.file(rel)), false, 'CONTROL: nothing written yet');
      assert.deepEqual(await A.chatData.setConvoId('v7', 'thread-of-john-4'), { ok: true }, 'CONTROL: a pointer of this chapter is taken once the notes are in');
      await until(() => fs.existsSync(h.file(rel)), 'the chapter file');
      assert.deepEqual(JSON.parse(fs.readFileSync(h.file(rel), 'utf8')).chat, { v7: 'thread-of-john-4' }, 'the file holds this chapter\'s pointer and no other');
    } finally { await h.stop(); }
  });
}
