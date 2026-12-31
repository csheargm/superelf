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
  assert.deepEqual(P.parse('#bible=42.3.16-18'), { bi: 42, ch: 3, v1: 16, v2: 18, verses: [16, 17, 18] });
  assert.deepEqual(P.parse(' #bible=0.1.1 '), { bi: 0, ch: 1, v1: 1, v2: 1, verses: [1] });
  for (const bad of ['', null, '#bible=42.3', '#bible=42.3.18-16', '#bible=42.0.1', '#bible=a.b.c',
    'javascript:alert(1)', '#bible=42.3.16"onclick', 'https://x.com/#bible=42.3.16', '#bible=420.3.1'])
    assert.equal(P.parse(bad), null, `refused: ${bad}`);
});

// Nightly review 2026-12-10: verses 16 and 18 were linked as 16-18, so opening the link lit verse 17 too.
test('a link with gaps names exactly its verses; old one-range links still parse; the list is strict', () => {
  assert.equal(P.link(42, 3, '16,18'), '#bible=42.3.16,18');
  assert.deepEqual(P.parse('#bible=42.3.16,18'), { bi: 42, ch: 3, v1: 16, v2: 18, verses: [16, 18] });
  assert.deepEqual(P.parse('#bible=42.3.16-17,20').verses, [16, 17, 20]);
  assert.deepEqual(P.parse(P.link(42, 3, 16, 18)).verses, [16, 17, 18], 'the old shape is unchanged');
  for (const bad of ['#bible=42.3.18,16', '#bible=42.3.16,16', '#bible=42.3.16-18,18', '#bible=42.3.16,20-19', '#bible=42.3.16,',
    '#bible=42.3.,16', '#bible=42.3.16,,18', '#bible=42.3.16, 18', '#bible=42.3.16,a', '#bible=42.3.0,1', '#bible=42.3.16,1800', '#bible=42.3.16-17-18'])
    assert.equal(P.parse(bad), null, `refused: ${bad}`);
  const odd = (n) => Array.from({ length: n }, (_, i) => 2 * i + 1).join(',');
  assert.equal(P.parse('#bible=18.119.' + odd(P.MAX_PARTS)).verses.length, P.MAX_PARTS, 'the cap itself is allowed');
  assert.equal(P.parse('#bible=18.119.' + odd(P.MAX_PARTS + 1)), null, 'one part over the cap is refused');
  assert.notEqual(P.html({ href: '#bible=42.3.16,18', label: 'x', lines: [{ n: 16, first: 'a' }] }), '', 'html accepts the list link');
});

// The host side, in every Bible copy (the flows themselves: test/bible-passage-e2e.test.mjs).
const COPIES = [['workspace', 'apps', 'bible', 'index.html'], ['workspace.example', 'apps', 'bible', 'index.html'], ['shared-apps', 'bible', 'index.html']];
test('host: a typed list with a backwards range is refused; the chapter in VERSES is known; the link lists the verses', () => {
  let seen = 0;
  for (const f of COPIES) {
    let s; try { s = read(...f); } catch { continue; }   // workspace/ may be absent on a fresh clone
    seen++; const at = f.join('/');
    const fn = /\nfunction reversedRange\(s\)\{[\s\S]*?\n  return false; \}\n/.exec(s);
    assert.ok(fn, `${at}: reversedRange`);
    const reversed = new Function(`${fn[0]}; return reversedRange;`)();
    for (const t of ['John 3:18-16,20', 'John 3:16,20-18', 'John 3:18-16', '约翰福音 3：18–16,20', '1 John 3:5 - 2'])
      assert.equal(reversed(t), true, `${at}: refused: ${t}`);
    for (const t of ['John 3:16-18,20', 'John 3:16,18', 'John 3:16', 'John 3', '1 John 3:16-18', 'John 10-3'])
      assert.equal(reversed(t), false, `${at}: allowed: ${t}`);
    assert.match(s, /\|\|reversedRange\(text\.substr\(r\.index,r\.length\)\)\) return \{ok:false,error:T\.bad\};/, `${at}: insertPassage refuses it with T.bad`);
    // The stale-chapter insert: VERSES is trusted only for the chapter it was rendered for.
    assert.match(s, /VERSES=verses; VERSES_AT=bookIdx\+'\.'\+chapter;/, `${at}: the render records its chapter`);
    assert.match(s, /let vs=VERSES;\n  if\(VERSES_AT!==r\.book\+'\.'\+r\.chapter\)\{ const g=await paBible\(r\.book\+1,r\.chapter\);/, `${at}: any other chapter is fetched`);
    assert.doesNotMatch(s, /if\(r\.book!==bookIdx\|\|r\.chapter!==chapter\)\{ const g=await paBible/, `${at}: never by the location alone`);
    assert.match(s, /PABiblePassage\.link\(r\.book,r\.chapter,list\)/, `${at}: the link names the verse list`);
    assert.match(s, /for\(const n of p\.verses\) PABiblePassage\.flash\(at\(n\)\);/, `${at}: only the linked verses flash`);
  }
  assert.ok(seen >= 2, 'the shipped copies were read (R14: never a vacuous pass)');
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
  assert.deepEqual(files.slice(files.indexOf('bible-passage.inline.html') + 1), ['note-spread.inline.html', 'note-curl.inline.html', 'note-visits.inline.html', 'note-phonetype.inline.html', 'ink-paint.inline.html', 'note-launch.inline.html', 'bible-first.inline.html', 'note-select.inline.html', 'note-paste.inline.html', 'note-xmove.inline.html', 'note-spread-press.inline.html', 'note-copypage.inline.html', 'note-spread-side.inline.html', 'pdf-ui.inline.html', 'pdf-import.inline.html', 'bookshelf.inline.html', 'journal-books.inline.html', 'study.inline.html', 'study-reader.inline.html', 'study-review.inline.html', 'journal-design.inline.html', 'bible-design.inline.html', 'bible-pages.inline.html', 'note-writing.inline.html', 'study-guides.inline.html', 'note-photo-style.inline.html', 'note-toolbar.inline.html', 'journal-covers.inline.html', 'journal-inline.inline.html', 'note-format.inline.html', 'note-format-art.inline.html'], 'only PANoteSpread, PANoteCurl and PANoteVisits, appended later, follow');
  for (const f of [['workspace', 'apps', 'bible', 'index.html'], ['workspace.example', 'apps', 'bible', 'index.html'], ['shared-apps', 'bible', 'index.html']]) {
    let s; try { s = read(...f); } catch { continue; }   // workspace/ may be absent on a fresh clone
    assert.ok(s.includes('<!--PA_BIBLE_PASSAGE_UI-->'), `${f.join('/')}: marker`);
    assert.match(s, /tools:window\.PABiblePassage\?\[\{id:'bible-passage',icon:'📖'/, `${f.join('/')}: the 📖 tool`);
    assert.match(s, /PANote\.registerLink\(\{test:s=>!!PABiblePassage\.parse\(s\),open:openPassageLink\}\)/, `${f.join('/')}: the link`);
    assert.match(s, /PATips\.register\(\{id:'bible-passage'/, `${f.join('/')}: the first-use tip`);
    assert.match(s, /if\(scroller\)\{ scroller\.detach\(\); scroller=null; \}\n(  if\(floatBar\)\{ floatBar\.detach\(\); floatBar=null; \}\n)?  if\(drawPad\)\{/, `${f.join('/')}: the scroller goes before the pad`);
  }
});

// Nightly review 2026-12-11: a passage link opened while its chapter loads. Every Bible copy asks VERSES_AT (the
// chapter the page HOLDS), not only bookIdx/chapter (the chapter it is going to). The real flow: bible-passage-e2e.
test('every Bible copy opens a passage link by the chapter the page holds (VERSES_AT)', () => {
  const copies = ['workspace.example/apps/bible/index.html', 'workspace/apps/bible/index.html', 'shared-apps/bible/index.html'];
  for (const rel of copies) { const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const m = /async function openPassageLink\(href\)\{[\s\S]*?\n\}/.exec(src);
    assert.ok(m, rel + ': openPassageLink found');
    assert.match(m[0], /VERSES_AT!==p\.bi\+'\.'\+p\.ch/, rel + ': the load is skipped only when the page holds the chapter'); }
});
