// Run the shipped storage code in the browser. Aborting after a successful put
// distinguishes a completed request from a committed IndexedDB transaction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skip, chromium } from './helpers-note-link.mjs';
import { OFFLINE_CORE, MERGE_BLOCK, SYNC_CORE } from './helpers-shell-broker.mjs';

async function storagePage(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://localhost/**', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: [OFFLINE_CORE, MERGE_BLOCK, SYNC_CORE].join('\n') });
  return page;
}

test('a failed mirror commit keeps the last durable save and retries without a second POST', { skip, timeout: 45000 }, async (t) => {
  const page = await storagePage(t);
  const result = await page.evaluate(async () => {
    const db = offDb(indexedDB), uid = () => 'owner', now = () => 42;
    const client = makeOffline({ db, uid, now, line: () => null, onLine: () => true, recall: () => null });
    const put = IDBObjectStore.prototype.put;
    let fail = true, remote = null, posts = 0;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (fail && this.name === OFF_FILES) {
        fail = false;
        request.addEventListener('success', () => this.transaction.abort());
      }
      return request;
    };
    const save = () => client.write('notes', 'entry-a.json', '{}', async () => ({ code: 'network' }));
    const counts = async () => [await db.count(OFF_WRITES), await db.count(OFF_FILES)];
    const first = [(await save()).ok, await counts()];
    const second = [(await save()).ok, await counts()];
    const sync = makeSync({ db, uid, now, reachable: async () => true, state: client.syncState,
      read: async () => remote ? { ok: true, text: remote } : { code: 'not-found' },
      post: async (_, name, text) => { posts++; remote = text; fail = true; return { ok: true }; },
      merge: mergeOffline });
    const aborted = [await sync.drain(), await counts()];
    return { first, second, aborted, retry: [await sync.drain(), await counts(), posts, remote] };
  });
  assert.deepEqual(result, { first: [false, [0, 0]], second: [true, [1, 1]],
    aborted: ['error', [1, 1]], retry: ['drained', [0, 1], 1, '{}'] });
});

// A reconnect takes a snapshot. Saves during its GET invalidate that snapshot,
// and saves during its POST need the just-uploaded version as their next base.
test('[webkit-ci] reconnect automatically sends the latest edit and preserves pages from another device', { skip, timeout: 45000 }, async (t) => {
  const page = await storagePage(t);
  const run = stage => page.evaluate(async stage => {
    const db = offDb(indexedDB), uid = () => 'owner', now = Date.now;
    let sync;
    const client = makeOffline({ db, uid, now, line: () => null, onLine: () => true, recall: () => null,
      kick: () => sync.drain() });
    const notebook = (id, updated) => JSON.stringify({ v: 3, updated, pages: [{ id, updated }] });
    const save = updated => client.write('notes', `entry-${stage}.json`, notebook('mine', updated), async () => ({ code: 'network' }));
    let remote = notebook('theirs', 1);
    const posts = [];
    const edit = async () => { await save(3); await save(4); };
    let reads = 0;
    sync = makeSync({ db, uid, now, reachable: async () => true, state: client.syncState, merge: mergeOffline,
      read: async () => {
        if (++reads === 1 && stage === 'read') await edit();
        return { ok: true, text: remote };
      },
      post: async (_, name, text) => {
        posts.push(JSON.parse(text).pages.map(p => [p.id, p.updated]));
        if (posts.length === 1 && stage !== 'read') await edit();
        if (stage === 'refused') return { ok: false, status: 403, error: 'denied' };
        remote = text;
        return { ok: true };
      } });
    await save(2);
    const result = await sync.drain();
    return { result, posts, pending: await db.count(OFF_WRITES), fail: client.status().fail };
  }, stage);
  const first = [['mine', 2], ['theirs', 1]], last = [['mine', 4], ['theirs', 1]];
  assert.deepEqual(await run('post'), { result: 'drained', posts: [first, last], pending: 0, fail: '' });
  assert.deepEqual(await run('read'), { result: 'drained', posts: [last], pending: 0, fail: '' });
  assert.deepEqual(await run('refused'), { result: 'failed', posts: [first], pending: 3, fail: 'denied' });
});
