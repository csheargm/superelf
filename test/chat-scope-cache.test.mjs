// 同一个 key，不同的章 · The same host key in another scope is another thread (review 2026-12-17 of opts.scopeAt).
// The Bible's chat key is the verse number alone and the page does not reset the chat on a chapter change. PAChat kept
// the loaded thread by key only (loadedKey) and adopted a late thread id by key only, so after John 3 v5 the chat opened
// on John 4 v5 showed John 3's thread and the next message went into John 3's conversation. A host that gives scopeAt
// now has the scope in both checks; a host that gives none (the Journal, every other app) is as before.
// The real chat-ui source, run against a shell stub whose turn a test holds open and names late.
// R11 searched: "loadedKey", "scopeAt", "getConvo()" in test/ (chat-open-supersede pins the open() line, bible-convo-bind
// the host's refusal, chat-scope-binding the new-chat key; none runs a turn across a scope change).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, CHAT, stripComments } from './helpers-app.mjs';
import { tick } from './helpers-drawer-search.mjs';
import { loadChatUi } from './helpers-stationery.mjs';

const el = (tag) => { const kids = [], qs = {}; return { tagName: tag, children: kids, style: {}, dataset: {}, className: '', value: '', classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
  appendChild: (k) => { kids.push(k); return k; }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, querySelector: (s) => (qs[s] ||= el('div')), querySelectorAll: () => [], focus() {}, isConnected: true, remove() { this.isConnected = false; },
  getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }), get firstChild() { return kids[0] ?? null; } }; };

// A shell that holds every turn open: the test names the thread (`name`) and ends the turn (`end`) when it chooses.
function shell() {
  const listeners = [], turns = [], loads = [];
  const say = (id, r) => listeners.forEach((f) => f({ data: { pa: 'res', id, ...r }, source: parent }));
  const parent = { postMessage: (m) => { if (!m || m.pa !== 'req') return;
    if (m.kind === 'chat') { turns.push({ convoId: m.convoId ?? null, message: m.message, name: (cid) => say(m.id, { ev: { type: 'convo', id: cid } }), end: () => say(m.id, { done: true, ev: { type: 'done', text: 'Answer' } }) }); return; }
    if (m.kind === 'convo') loads.push(m.convoId);
    const r = m.kind === 'convo' ? { ok: true, data: { messages: [{ role: 'me', text: 'asked in ' + m.convoId }] } } : m.kind === 'render-md' ? { ok: true, html: '<p>x</p>' } : { ok: true, convos: [] };
    setTimeout(() => say(m.id, r), 0); } };
  const { PAChat } = loadChatUi({ win: { addEventListener: (t, f) => { if (t === 'message') listeners.push(f); } }, parent });
  listeners.forEach((f) => f({ data: { pa: 'prefs', models: [{ id: 'claude', label: 'Claude' }] }, source: parent }));   // the shell's model list: a turn waits for it
  return { PAChat, turns, loads };
}
// A host that keeps key→thread per place, as the Bible keeps verse→thread per chapter file: it refuses a pointer for a
// place that is not the open one. `scoped: false` is a host with no scopeAt (one flat map, the Journal's shape).
function host(S, { scoped = true, placeOf = (k, place) => place } = {}) {
  const H = { place: 'john-3', map: {}, asked: [], refused: [] };
  const slot = (k, place) => (scoped ? place + '/' : '') + k;
  const opts = { getConvoId: (k) => { H.asked.push(k); return H.map[slot(k, H.place)]; },
    setConvoId: (k, id, at) => { if (scoped && at !== undefined && at !== H.place) { H.refused.push([k, id, at]); return { ok: false }; } H.map[slot(k, H.place)] = id; return { ok: true }; } };
  if (scoped) opts.scopeAt = (k) => placeOf(k, H.place);
  H.chat = S.PAChat.mount(el('div'), opts);
  return H;
}

test('a thread id that arrives after the host moved to another scope is not adopted, and the same key there starts its own thread', async () => {
  const S = shell(), H = host(S);
  await H.chat.open('v5');
  const sent = H.chat.send('why born again?'); await tick(5);
  assert.equal(S.turns.length, 1, 'CONTROL: the turn is out'); assert.equal(S.turns[0].convoId, null, 'CONTROL: a first turn names no thread');
  H.place = 'john-4';                          // the reader closed the chat and moved on before the node named the thread
  S.turns[0].name('c-john-3'); S.turns[0].end(); await sent; await tick(5);
  assert.deepEqual(H.refused, [['v5', 'c-john-3', 'john-3']], 'CONTROL: the host is handed the id with the place it was asked on, and refuses');
  assert.equal(H.chat.getConvo(), null, 'the chat does not take John 3\'s thread as its current one');
  assert.notEqual(await H.chat.open('v5'), false, 'v5 opened on John 4');
  assert.equal(H.asked.length, 2, 'the same key in another scope is read again from the host, not kept from the cache');
  const again = H.chat.send('and the well?'); await tick(5);
  assert.equal(S.turns.length, 2, 'CONTROL: the second turn is out');
  assert.equal(S.turns[1].convoId, null, 'the next message starts John 4\'s own thread, not John 3\'s conversation');
  S.turns[1].name('c-john-4'); S.turns[1].end(); await again; await tick(5);
  assert.equal(H.map['john-4/v5'], 'c-john-4', 'and that thread is bound where it was asked');
  assert.equal(H.chat.getConvo(), 'c-john-4');
});

test('a finished thread is not shown or continued under the same key of another scope', async () => {
  const S = shell(), H = host(S);
  H.map['john-4/v5'] = 'c-john-4-own';
  await H.chat.open('v5');
  const sent = H.chat.send('why born again?'); await tick(5);
  S.turns[0].name('c-john-3'); S.turns[0].end(); await sent; await tick(5);
  assert.equal(H.chat.getConvo(), 'c-john-3', 'CONTROL: named in time, the thread is adopted'); assert.equal(H.map['john-3/v5'], 'c-john-3');
  H.place = 'john-4';
  await H.chat.open('v5'); await tick(5);
  assert.equal(H.chat.getConvo(), 'c-john-4-own', 'John 4 v5 opens its own thread');
  assert.deepEqual(S.loads, ['c-john-4-own'], 'and loads that conversation');
  const again = H.chat.send('and the well?'); await tick(5);
  assert.equal(S.turns[1].convoId, 'c-john-4-own', 'the next message continues John 4\'s thread');
  S.turns[1].end(); await again;
});

test('CONTROL: in the same scope the late id is adopted and the loaded thread is kept, with scopeAt and without', async () => {
  for (const scoped of [true, false]) {
    const S = shell(), H = host(S, { scoped });
    await H.chat.open('v5');
    const sent = H.chat.send('q'); await tick(5);
    if (!scoped) H.place = 'john-4';             // a host with no scopeAt has no place: nothing the chat can see changed
    S.turns[0].name('c-1'); await tick(2);
    assert.equal(H.chat.getConvo(), 'c-1', `scopeAt ${scoped}: adopted while the same scope is shown`);
    S.turns[0].end(); await sent; await tick(5);
    await H.chat.open('v5');
    assert.equal(H.asked.length, 1, `scopeAt ${scoped}: the same thread is kept, not read again`);
    const again = H.chat.send('q2'); await tick(5);
    assert.equal(S.turns[1].convoId, 'c-1', `scopeAt ${scoped}: the next turn continues it`);
    S.turns[1].end(); await again;
  }
});

test('a key the host places nowhere (scopeAt answers undefined, the whole-Bible chat) is one thread wherever the host is', async () => {
  const S = shell(), H = host(S, { placeOf: (k, place) => (k === 'general' ? undefined : place) });
  await H.chat.open('general');
  const sent = H.chat.send('q'); await tick(5);
  H.place = 'john-4';
  S.turns[0].name('c-gen'); S.turns[0].end(); await sent; await tick(5);
  assert.equal(H.chat.getConvo(), 'c-gen', 'adopted: this key belongs to no place');
  await H.chat.open('general');
  assert.equal(H.asked.length, 1, 'and its loaded thread is kept across the move');
});

test('the Bible places a verse key in its chapter file and the whole-Bible and summary keys nowhere (each copy)', () => {
  for (const rel of ['shared-apps/bible/index.html', 'workspace.example/apps/bible/index.html', 'workspace/apps/bible/index.html']) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;          // the live copy may be absent on a fresh clone
    const m = /\n  scopeAt:([^\n]*?),   \/\//.exec(fs.readFileSync(p, 'utf8'));
    assert.ok(m, `${rel}: scopeAt exists`);
    // eslint-disable-next-line no-new-func
    const scopeAt = new Function('ANN_PATH', 'window', 'PADrawerSummary', 'return ' + m[1]);
    const PS = { isScope: (k) => String(k).startsWith('summary:') };
    const f = scopeAt('notes/43-3.json', { PADrawerSummary: PS }, PS);
    assert.equal(f('v5'), 'notes/43-3.json', `${rel}: a verse belongs to the open chapter`);
    assert.equal(f('general'), undefined, `${rel}: the whole-Bible chat belongs to no chapter`);
    assert.equal(f(null), undefined, `${rel}: an unkeyed New Chat belongs to no chapter (setConvoId binds it nowhere)`);
    assert.equal(f(''), undefined, `${rel}: an empty key belongs to no chapter`);
    assert.equal(f('summary:2026-11'), undefined, `${rel}: a summary thread belongs to no chapter`);
  }
});

test('one rule in the source: every check that keeps or adopts a thread by key also asks the scope', () => {
  const src = stripComments(CHAT);
  assert.match(src, /const scopeNow=k=>opts\.scopeAt\?opts\.scopeAt\(k\):undefined;/, 'one reader of the host\'s place');
  assert.match(src, /if\(k===loadedKey&&scopeNow\(k\)===loadedAt\)\{/, 'open() keeps the loaded thread only in the scope it was loaded in');
  assert.match(src, /const shownStill=\(\)=>\(myLoad===_loadSeq\|\|\(k!=null&&k!==''&&key===k\)\)&&scopeNow\(k\)===at;/, 'send() adopts and titles only while the scope it was sent in is the host\'s');
  assert.equal(src.split('myLoad===_loadSeq||(k!=null&&k!==\'\'&&key===k)').length, 2, 'and no second copy of the key-only check is left');
  assert.equal(src.split('k===loadedKey').length, 2, 'nor of the key-only cache check');
});
