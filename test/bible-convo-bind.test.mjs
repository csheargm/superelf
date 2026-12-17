// 对话指针只写入自己的章 · A verse's conversation pointer (the Bible's chatData.setConvoId, called by PAChat when the node
// names a turn's thread) is written only into the chapter it belongs to. Review 2026-12-17 of the nightly fix that made
// saveAnn refuse for the whole notes read: setConvoId put the pointer in ANN BEFORE it asked saveAnn, so a pointer
// refused while a chapter with NO notes file was being read stayed in memory (an absent read replaces nothing) and that
// chapter's next save wrote it. The earlier test seeded a notes file, whose read replaces ANN.chat, and missed it.
// The real page source of each copy on the real harness (helpers-app: a real server behind the app's relay).
// The same review, second finding: a turn asked on John 3 v5 whose thread is named after the reader moved to John 4 was
// bound to John 4's own v5 (the key is the verse number alone). PAChat now takes the host's place for the scope when
// the turn is sent (opts.scopeAt) and hands it back with the id; the Bible refuses a pointer whose chapter is not open.
// R11 searched: "setConvoId", "ANN.chat[k]=id", "scopeAt" in test/ (app-load, chat-scope-binding, note-summary-hosts and
// bible-first-e2e cover the null key, a failed write, the summary scope and the seeded-file window; none this case).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startHarness, runApp, until, CHAT } from './helpers-app.mjs';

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

for (const app of ['bible (template)', 'bible (live)']) {
  test(`${app}: a thread named after the reader moved on is not bound to the same verse number of the chapter now open`, async () => {
    const { h, A } = await page(app);
    try {
      const rel = 'notes/43-4.json';
      h.put(rel, { notes: {}, draws: {}, chat: { v5: 'john-4-own-thread' } });
      A.setCh(42, 3); assert.equal(await A.loadAnn(), true);
      const chat = A.captured.chats[0];
      const at = chat.opts.scopeAt('v5');   // as PAChat takes it when the turn is sent, on John 3
      assert.equal(typeof at, 'string', 'CONTROL: the host names a place for the scope');
      A.setCh(42, 4); assert.equal(await A.loadAnn(), true);   // the reader moved on and John 4's notes are in
      const before = fs.readFileSync(h.file(rel), 'utf8');
      const r = await chat.opts.setConvoId('v5', 'john-3-late-thread', at);   // the node names John 3's thread only now
      assert.equal(r.ok, false, 'refused: that chapter is no longer the open one'); assert.ok(A.noticeOn(), 'and the reader is told');
      assert.equal(A.ANN.chat.v5, 'john-4-own-thread', 'John 4 keeps its own thread for v5');
      assert.equal(fs.readFileSync(h.file(rel), 'utf8'), before, 'and its file is untouched');
      const here = chat.opts.scopeAt('v5');
      assert.notEqual(here, at, 'CONTROL: the place follows the chapter');
      assert.deepEqual(await chat.opts.setConvoId('v5', 'john-4-new-thread', here), { ok: true }, 'CONTROL: a turn sent on the open chapter binds');
      await until(() => JSON.parse(fs.readFileSync(h.file(rel), 'utf8')).chat.v5 === 'john-4-new-thread', 'the pointer in John 4\'s file');
      assert.equal((await chat.opts.setConvoId('general', 'whole-bible-thread', at)).ok, true, 'the whole-Bible chat belongs to no chapter: bound wherever the reader is');
    } finally { await h.stop(); }
  });
}

test('PAChat takes the host\'s place for the scope when the turn is SENT and hands it back with the thread id', () => {
  const send = CHAT.slice(CHAT.indexOf('async function send(text,o){'));
  const taken = send.indexOf('const at=scopeNow(k);'), asked = send.indexOf('await reqChat(');
  assert.ok(taken > 0 && taken < asked, 'taken before the turn is asked, in the same step as the scope key');
  assert.ok(send.indexOf('const k=key, myLoad=_loadSeq;') < taken && !send.slice(send.indexOf('const k=key, myLoad=_loadSeq;'), taken).includes('await '), 'with no await between the key and the place');
  assert.match(send, /if\(ev\.type==='convo'&&ev\.id&&ev\.id!==cid\)\{ setCid\(k,ev\.id,at\);/, 'the id is saved with that place');
  assert.match(CHAT, /const scopeNow=k=>opts\.scopeAt\?opts\.scopeAt\(k\):undefined;/, 'the place is the host\'s scopeAt for that key (one reader, test/chat-scope-cache.test.mjs)');
  assert.match(CHAT, /function setCid\(k,id,at\)\{[\s\S]*?if\(opts\.setConvoId\)\{ opts\.setConvoId\(k,id,at\); return; \}/, 'and the host gets it');
});
