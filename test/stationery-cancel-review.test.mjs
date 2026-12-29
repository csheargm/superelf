// Cancel during the automatic layout check (web/stationery-picker.inline.html, run from the SHIPPED file).
// By then the design has ARRIVED: the server keeps its answer until the page acknowledges it, and a cancel
// stops nothing there (lib/template-jobs.mjs never discards a finished answer on a cancel). Unacknowledged,
// the next visit to Templates saved the cancelled design. Cancel must acknowledge the job.
// 排版检查时取消：设计已在服务器上完成，必须确认该任务，否则下次打开模板页会把已取消的设计保存下来。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountStudio, fakeCanvasDoc, svg, replaceOnce, FakeEl } from './helpers-stationery.mjs';
import { settle, deferred } from './helpers-timing.mjs';

const GOOD = svg('<rect width="816" height="1056" fill="#fffaf2"/><circle cx="60" cy="60" r="30" fill="#f2b8c6"/>');
const ACK = "if(doneJob) window.PAChat.finishTemplate(doneJob); ";

// The Journal's Templates screen with background jobs on (autoSave) and a vision lane, so the layout check runs.
// The check's upload is held open: that is the moment the person presses Cancel.
function reviewing(t, mutate, studioMutate) {
  const turns = [], acks = [], saved = [], upload = deferred(), listed = deferred(), on = {}; let uploads = 0;
  const ai = (message, o) => new Promise((res) => turns.push({ o, res }));
  const PAChat = { lanes: () => [{ id: 'eye', label: 'Eye', provider: 'ollama', vision: true }],
    finishTemplate: (job, cancel = false) => { acks.push({ ...job, cancel }); return Promise.resolve({ ok: true }); },
    templateJobs: () => listed.promise, templateAnswer: async () => ({ ok: true, data: { messages: [{ role: 'md', text: GOOD }] } }) };
  const studio = { ai, store: { saveMine: async (tpl) => { saved.push(tpl); return { ok: true }; } },
    upload: () => { uploads++; return upload.promise; } };
  const doc = { ...fakeCanvasDoc(), addEventListener(type, fn) { on[type] = fn; } };
  const m = mountStudio(mutate, studioMutate, ai, { PAChat }, { autoSave: true, studio }, undefined,
    { document: doc, win: { addEventListener() {}, PAChat } });
  t.after(async () => { upload.resolve({ ok: false }); for (const x of turns) x.res({ ok: false, error: 'test over' }); await m.end(); });
  m.btn('✨').click();
  const check = m.host.querySelectorAll('.pst-review')[0];
  assert.equal(check.value, 'eye', 'the vision lane offers the layout check');
  check.checked = true;
  m.btn('Design ·').click();
  return { ...m, turns, acks, saved, upload, listed, refresh: () => on.visibilitychange(), uploads: () => uploads };
}
const answer = async (f) => { f.turns[0].res({ ok: true, text: GOOD, convoId: 'convo1', error: '' }); await settle(); };

test('Cancel during the layout check acknowledges the finished server job, so Templates never saves it later', async (t) => {
  const f = reviewing(t); const job = f.turns[0].o.templateJob;
  assert.match(job?.id || '', /^[a-f0-9]{24}$/, 'the design ran as a server template job');
  await answer(f);
  assert.match(f.say(), /Checking layout/); assert.equal(f.uploads(), 1, 'the check is in flight');
  f.btn('Cancel ·').click(); await settle();
  assert.equal(f.acks.length, 1, 'one acknowledgement');
  assert.equal(f.acks[0].id, job.id); assert.equal(f.acks[0].convoId, 'convo1');
  assert.equal(f.acks[0].cancel, false, 'an acknowledgement, not a cancel: the server ignores a cancel for a finished answer');
  assert.deepEqual(f.saved, [], 'the cancelled design is not saved');
  assert.match(f.say(), /Cancelled/);
});
test('MUTATION: without the acknowledgement the finished job stays on the server (the reported bug)', async (t) => {
  const f = reviewing(t, replaceOnce(ACK, ''));
  await answer(f);
  f.btn('Cancel ·').click(); await settle();
  assert.deepEqual(f.acks, [], 'the control: the test above can fail');
});
test('Cancel while the model still designs sends no acknowledgement (the channel cancels that job)', async (t) => {
  const f = reviewing(t);
  f.btn('Cancel ·').click(); await settle();
  assert.equal(f.turns[0].o.signal.aborted, true);
  assert.deepEqual(f.acks, []);
});
test('a check that ends by itself saves once and acknowledges once (the main flow is unchanged)', async (t) => {
  const f = reviewing(t);
  await answer(f);
  assert.deepEqual(f.saved, [], 'nothing is saved while the check runs');
  f.upload.resolve({ ok: false }); await settle();   // the check is unavailable: the original is kept and auto-saved
  assert.equal(f.saved.length, 1); assert.equal(f.acks.length, 1); assert.equal(f.acks[0].cancel, false);
});

// Nightly review 2026-12-29. The Templates screen's job refresh (web/stationery-studio.inline.html background) skips
// the job the page is running. A refresh already waiting for the job list when Cancel was pressed then met a job that
// was no longer "the running one", read its finished answer and saved it. A cancelled job is now never saved.
// 取消时任务列表刷新正在进行：刷新回来后不得保存已取消的设计。
FakeEl.prototype.getClientRects = () => [{}];   // the Templates screen is on screen, so its refresh runs
const cancelDuringRefresh = async (t, studioMutate) => {
  const f = reviewing(t, undefined, studioMutate); const job = f.turns[0].o.templateJob;
  await answer(f);
  f.refresh(); await settle();                      // the refresh now waits for the job list
  f.btn('Cancel ·').click(); await settle();
  f.listed.resolve({ ok: true, convos: [{ id: job.id, name: 'pink dots', state: 'done', convoId: 'convo1', answer: 0 }] });
  await settle(40);
  return f;
};
test('Cancel while the job list is being refreshed: the cancelled design is not saved when the list arrives', async (t) => {
  const f = await cancelDuringRefresh(t);
  assert.deepEqual(f.saved, [], 'nothing is saved');
  assert.match(f.say(), /Cancelled/, 'and the screen still says Cancelled, not Saved');
});
test('MUTATION: a refresh that forgets the cancel saves the cancelled design (the reported bug)', async (t) => {
  const f = await cancelDuringRefresh(t, replaceOnce('&&!cancelled.has(job.id);', ';'));
  assert.equal(f.saved.length, 1, 'the control: the test above can fail');
});
