// 📖 Bible text into the note (ADR 0055): PABiblePassage's link / parse / html, and the note engine's
// registered place links (PANote.registerLink). What runs here is EXTRACTED from the shipped files.
// The user flow (open a note, 📖, insert, the link jumps back) is test/bible-passage-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const SRC = read('web', 'bible-passage.inline.html');
const script = /<script id="pbp-script">([\s\S]*?)<\/script>/.exec(SRC)[1];
const win = {};
new Function('window', 'document', script)(win, {});
const P = win.PABiblePassage;

test('link and parse round-trip; parse is strict (digits only, v2 >= v1)', () => {
  assert.equal(P.link(42, 3, 16), '#bible=42.3.16');
  assert.equal(P.link(42, 3, 16, 18), '#bible=42.3.16-18');
  assert.equal(P.link(42, 3, 16, 16), '#bible=42.3.16', 'a one-verse range has no dash');
  assert.deepEqual(P.parse('#bible=42.3.16-18'), { bi: 42, ch: 3, v1: 16, v2: 18 });
  assert.deepEqual(P.parse(' #bible=0.1.1 '), { bi: 0, ch: 1, v1: 1, v2: 1 });
  for (const bad of ['', null, '#bible=42.3', '#bible=42.3.18-16', '#bible=42.0.1', '#bible=a.b.c',
    'javascript:alert(1)', '#bible=42.3.16"onclick', 'https://x.com/#bible=42.3.16', '#bible=420.3.1'])
    assert.equal(P.parse(bad), null, `refused: ${bad}`);
});

test('html: a quote of the verses, the link line, then an empty paragraph; text is escaped', () => {
  const h = P.html({ href: '#bible=42.3.16', label: '约翰福音 3:16 · John 3:16',
    lines: [{ n: 16, first: '神爱世人 <script>', second: 'For God so loved & "the" world' }] });
  assert.equal(h, '<blockquote><b>16</b> 神爱世人 &lt;script&gt;<br>For God so loved &amp; &quot;the&quot; world'
    + '<br>— <a href="#bible=42.3.16">约翰福音 3:16 · John 3:16</a></blockquote><p><br></p>');
  assert.equal(P.html({ href: 'javascript:x', label: 'x', lines: [{ n: 1, first: 'a' }] }), '', 'a bad link builds nothing');
  assert.equal(P.html({ href: '#bible=1.1.1', label: 'x', lines: [] }), '', 'no verses, nothing (R14: never an empty quote)');
});

test('bilingual strings, 中文 first like the Bible\'s other labels', () => {
  for (const k of ['btn', 'label', 'insert', 'cancel', 'bad', 'failed', 'tip']) assert.match(P.TXT[k], /[一-鿿].* · [A-Z📖]/u, k);
  assert.match(SRC, /\.pbp-in\{[^}]*font-size:16px;min-height:44px/, 'the field: 16px text, 44px tall');
  assert.match(SRC, /\.pbp-row button\{[^}]*min-height:44px;min-width:44px/, 'finger-sized buttons');
});

// The engine's DOM-free core (the same slice test/note-link.test.mjs runs).
function core() {
  const src = read('web', 'note-ui.inline.html');
  const from = src.indexOf('  const SCHEMA='), to = src.indexOf('\n  function Note(host, opts){');
  assert.ok(from > 0 && to > from);
  return new Function(`${src.slice(from, to)}\n return {safeLinkHref, OWN_LINKS};`)();
}
test('a #bible= link is kept only on a page that registered it; a throwing test() is a no', () => {
  const G = core();
  assert.equal(G.safeLinkHref('#bible=42.3.16'), null, 'CONTROL: unregistered, refused (the link unwraps to its words)');
  G.OWN_LINKS.push({ test: (s) => !!P.parse(s), open() {} });
  assert.equal(G.safeLinkHref('#bible=42.3.16'), '#bible=42.3.16');
  assert.equal(G.safeLinkHref('#bible=42.3.16 x'), null, 'still the bad-character rule first');
  assert.equal(G.safeLinkHref('javascript:alert(1)'), null, 'the scheme rule is untouched');
  G.OWN_LINKS.push({ test: () => { throw new Error('boom'); }, open() {} });
  assert.equal(G.safeLinkHref('#nope'), null);
});

test('served: web.mjs registers bible-passage last; every Bible copy carries its marker and wires 📖', () => {
  const web = read('web.mjs');
  const list = web.slice(web.indexOf('const PA_COMPONENTS = ['), web.indexOf('\n];', web.indexOf('const PA_COMPONENTS = [')));
  const files = [...list.matchAll(/file: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(files.slice(files.indexOf('bible-passage.inline.html') + 1), ['note-spread.inline.html', 'note-curl.inline.html'], 'only PANoteSpread and PANoteCurl, appended later, follow');
  for (const f of [['workspace', 'apps', 'bible', 'index.html'], ['workspace.example', 'apps', 'bible', 'index.html'], ['shared-apps', 'bible', 'index.html']]) {
    let s; try { s = read(...f); } catch { continue; }   // workspace/ may be absent on a fresh clone
    assert.ok(s.includes('<!--PA_BIBLE_PASSAGE_UI-->'), `${f.join('/')}: marker`);
    assert.match(s, /tools:window\.PABiblePassage\?\[\{id:'bible-passage',icon:'📖'/, `${f.join('/')}: the 📖 tool`);
    assert.match(s, /PANote\.registerLink\(\{test:s=>!!PABiblePassage\.parse\(s\),open:openPassageLink\}\)/, `${f.join('/')}: the link`);
    assert.match(s, /PATips\.register\(\{id:'bible-passage'/, `${f.join('/')}: the first-use tip`);
    assert.match(s, /if\(scroller\)\{ scroller\.detach\(\); scroller=null; \}\n(  if\(floatBar\)\{ floatBar\.detach\(\); floatBar=null; \}\n)?  if\(drawPad\)\{/, `${f.join('/')}: the scroller goes before the pad`);
  }
});
