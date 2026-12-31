// The walking starter's own script, run against a small stand-in page (no browser needed, so CI runs it).
// The stand-in keeps what the script relies on: values, hidden/disabled flags, handlers and the row buttons.
// Nightly review 2026-12-31: changing the date while editing a walk dropped the edit and emptied the minutes
// box, so pressing Add made a second walk instead of updating the first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { walkingHTML } from '../lib/studio-walking.mjs';

function element() {
  const el = { value: '', hidden: false, disabled: false, textContent: '', children: [], focus() {}, reportValidity: () => true,
    replaceChildren() { el.children = []; }, append(child) { el.children.push(child); },
    get valueAsNumber() { return Number(el.value); }, get firstChild() { return el.children[0]; },
    // Only the one row template the script writes: a label and two buttons.
    set innerHTML(html) { el.children = [...html.matchAll(/<(span|button)\b/g)].map(element); } };
  return el;
}
async function open(saved) {
  const nodes = new Map();
  for (const [, tag, attrs] of walkingHTML.matchAll(/<(input|button|div|strong|b)\b([^>]*)>/g)) {
    const key = /\bid="(\w+)"/.exec(attrs)?.[1] ? '#' + /\bid="(\w+)"/.exec(attrs)[1] : /role="status"/.test(attrs) ? '[role=status]' : null;
    if (!key) continue;
    nodes.set(key, Object.assign(element(), { hidden: /\shidden\b/.test(attrs), disabled: /\sdisabled\b/.test(attrs), tag }));
  }
  const store = { value: saved, writes: 0 };
  const file = { load: async () => (store.value ? { state: 'ok', value: store.value } : { state: 'first' }),
    save: async (value) => { store.value = JSON.parse(JSON.stringify(value)); store.writes++; } };   // falsy answer = saved, as PAStore answers
  const document = { body: { inert: false }, querySelector: (q) => nodes.get(q), createElement: element };
  const script = /<script>([\s\S]*)<\/script>/.exec(walkingHTML)[1];
  vm.runInNewContext(script, { document, PAStore: { file: () => file }, Date, Error, Array, console });
  await new Promise((r) => setImmediate(r));
  const settle = () => new Promise((r) => setImmediate(r));
  return { get: (q) => nodes.get(q), store, settle };
}

test('changing the date while editing a walk keeps the edit, and Save updates that walk', async () => {
  const page = await open();
  const date = page.get('#date'), minutes = page.get('#minutes'), today = date.value;
  assert.match(today, /^\d{4}-\d\d-\d\d$/);
  minutes.value = '30';
  page.get('#add').onclick();
  await page.settle();
  assert.deepEqual(page.store.value.walks, [{ date: today, minutes: 30 }]);

  page.get('#entries').children[0].children[1].onclick();   // Edit
  assert.equal(minutes.value, 30);
  assert.equal(page.get('#save').hidden, false);
  const day = new Date(today + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - 1);
  date.value = day.toISOString().slice(0, 10);
  date.onchange();
  assert.equal(String(minutes.value), '30', 'the minutes box keeps its value');
  assert.equal(page.get('#save').hidden, false, 'still editing: Save stays');
  assert.equal(page.get('#add').hidden, true);
  minutes.value = '45';
  page.get('#save').onclick();
  await page.settle();
  assert.deepEqual(page.store.value.walks, [{ date: date.value, minutes: 45 }], 'one walk, updated: no duplicate');
  assert.equal(page.get('#save').hidden, true, 'the edit ends once saved');
});

test('changing the date while adding keeps the typed minutes', async () => {
  const page = await open();
  const date = page.get('#date'), minutes = page.get('#minutes');
  minutes.value = '20';
  date.value = '2027-03-03';
  date.onchange();
  assert.equal(minutes.value, '20');
  page.get('#add').onclick();
  await page.settle();
  assert.deepEqual(page.store.value.walks, [{ date: '2027-03-03', minutes: 20 }]);
});
