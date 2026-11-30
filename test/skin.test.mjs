// 外观皮肤 · Skins (web/skins.js, web/theme-tokens.css, web/skin-home.css): every skin the picker offers has a whole
// palette that reads (contrast measured here, not estimated), the shell carries picker + script + home overrides, the
// app frame gets the skin in its prefs, and PASkin keeps only a known id on this device. The real-browser flow is
// test/skin-e2e.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readShell } from '../lib/shellhtml.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SKIN_JS = read('web/skins.js');
const pickerIds = () => [...SKIN_JS.matchAll(/\{id:'(\w+)'/g)].map((m) => m[1]);
const CORE = ['--bg', '--card', '--text', '--muted', '--line', '--accent', '--accent-fill', '--on-accent', '--accent-soft', '--danger', '--ok', '--warn', '--panel', '--hv-a', '--hv-b', '--hv-c', '--hv-d'];

function block(css, sel) { const i = css.indexOf(sel + '{'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); }
function tokens(body) { const o = {}; for (const m of body.matchAll(/(--[\w-]+):([^;]+);/g)) o[m[1]] = m[2].trim(); return o; }
function lum(hex) {
  const h = hex.replace('#', ''); assert.equal(h.length, 6, hex);
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('skins: the picker offers classic + four skins, and each skin has a whole palette', () => {
  const css = read('web/theme-tokens.css');
  assert.deepEqual(pickerIds(), ['classic', 'kids', 'teen', 'young', 'pro']);
  assert.equal(css.includes('data-skin="classic"'), false, 'classic is no attribute: the palette above, unchanged');
  for (const id of pickerIds().filter((i) => i !== 'classic')) {
    const t = tokens(block(css, `:root[data-skin="${id}"]`));
    for (const v of CORE) assert.ok(t[v], `${id} sets ${v}`);
  }
});

test('skins: every palette reads — text, muted text, accent text and white-on-button contrast (WCAG, measured)', () => {
  const css = read('web/theme-tokens.css');
  const pal = pickerIds().filter((i) => i !== 'classic').map((id) => [id, tokens(block(css, `:root[data-skin="${id}"]`))]);
  const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark){ :root[data-skin="pro"]'));
  pal.push(['pro dark', { ...pal.find(([i]) => i === 'pro')[1], ...tokens(block(dark, ':root[data-skin="pro"]')) }]);
  for (const [id, t] of pal) {
    assert.ok(ratio(t['--text'], t['--bg']) >= 12, `${id} text/bg`);
    assert.ok(ratio(t['--text'], t['--card']) >= 12, `${id} text/card`);
    assert.ok(ratio(t['--muted'], t['--bg']) >= 4.5, `${id} muted/bg ${ratio(t['--muted'], t['--bg']).toFixed(2)}`);
    assert.ok(ratio(t['--accent'], t['--card']) >= 4.5, `${id} accent text/card ${ratio(t['--accent'], t['--card']).toFixed(2)}`);
    assert.ok(ratio(t['--on-accent'], t['--accent-fill']) >= 4.5, `${id} on-accent/fill ${ratio(t['--on-accent'], t['--accent-fill']).toFixed(2)}`);
  }
});

test('skins: white-on controls on the home take the skin\'s button colour, never a pale --hv-* stop (GPT review)', () => {
  const css = read('web/skin-home.css');
  assert.match(css, /#demoSignin\.h-signin\{ background:linear-gradient\(135deg,var\(--accent-fill\),color-mix\(in srgb,var\(--accent-fill\) 70%,#000\)\); color:var\(--on-accent\); \}/);
  assert.equal(/#send[^{]*\{[^}]*--hv-/.test(css), false, 'no --hv-* behind the send arrow');
  for (const g of ['g1', 'g2', 'g3']) assert.match(css, new RegExp(`\\.st\\.${g}\\{ background:linear-gradient\\(135deg,color-mix\\(in srgb,var\\(--hv-\\w\\) 85%,#000\\)`), `${g} deepened`);
  assert.match(css, /\.h-avatar\{ background:linear-gradient\(135deg,color-mix\(in srgb,var\(--hv-d\) 65%,#000\)/, 'the avatar initial reads');
  assert.match(css, /#send:not\(\.stop\)/, 'the Stop state keeps its danger colour');
});

test('skins: a light skin pins color-scheme so a dark OS does not paint dark form controls on it', () => {
  const css = read('web/theme-tokens.css');
  for (const id of ['kids', 'young']) assert.match(block(css, `:root[data-skin="${id}"]`), /color-scheme:light;/, id);
  assert.match(block(css, ':root[data-skin="teen"]'), /color-scheme:dark;/);
});

test('skins: the shell inlines the script, the home overrides and the picker row; the frame prefs carry the skin', () => {
  const shell = readShell(ROOT);
  assert.ok(shell.includes('const PASkin=') && shell.includes('id="skinRow"'));
  assert.ok(shell.includes(read('web/skin-home.css')));
  assert.ok(shell.includes(read('web/theme-tokens.css')));
  assert.ok(shell.indexOf('#skinRow{') > shell.indexOf('/* PA home v2'), 'skin-home.css comes after home-v2.css, so it wins');
  assert.match(shell, /PASkin\.mount\(\)/);
  assert.match(shell, /const m=\{pa:'prefs',[^\n]*skin:typeof PASkin!=='undefined'\?PASkin\.current\(\)/, 'sendAppPrefs posts the skin to the app frame');
});

test('skins: a first-use tip follows the skin, not the OS mode (a teen tip on a light OS was dark on dark)', () => {
  assert.match(read('web/tips.inline.html'), /:root\[data-skin\] \.pat-tip\{background:var\(--card\);color:var\(--text\)\}/);
});

test('skins: every app page applies {pa:prefs, skin} from the shell only, and only a plain id', () => {
  const web = read('web.mjs');
  const snip = web.slice(web.indexOf('const PA_PREFS_SNIPPET'), web.indexOf("<\\/script>';", web.indexOf('const PA_PREFS_SNIPPET')));
  assert.match(snip, /e\.source===parent&&typeof m\.skin==="string"/);
  assert.match(snip, /\/\^\[a-z\]\{1,16\}\$\/\.test\(m\.skin\)&&m\.skin!=="classic"\) r\.setAttribute\("data-skin",m\.skin\); else r\.removeAttribute\("data-skin"\)/);
});

// PASkin in a minimal DOM: the attribute, the stored id, the picker's pressed state, the push to the app frame.
function load({ stored = null, blocked = false } = {}) {
  const attrs = {}; const store = { pa_skin: stored }; const pushes = []; const listeners = {};
  const btn = (id) => { const a = {}; return { dataset: { skin: id }, setAttribute: (k, v) => { a[k] = v; }, a }; };
  const buttons = ['classic', 'kids', 'teen', 'young', 'pro'].map(btn);
  const row = { dataset: {}, set innerHTML(h) { this.html = h; }, addEventListener: (t, f) => { row.click = f; }, querySelectorAll: () => buttons };
  const ctx = {
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } },
      getElementById: (id) => (id === 'skinRow' ? row : null), addEventListener: () => {} },
    localStorage: { getItem: (k) => { if (blocked) throw new Error('blocked'); return store[k]; }, setItem: (k, v) => { if (blocked) throw new Error('blocked'); store[k] = v; } },
    addEventListener: (t, f) => { listeners[t] = f; }, sendAppPrefs: (w) => pushes.push(w),
  };
  vm.createContext(ctx); vm.runInContext(SKIN_JS + '\nthis.PASkin=PASkin;', ctx);
  return { PASkin: ctx.PASkin, attrs, store, pushes, row, buttons, listeners };
}

test('PASkin: applies the stored skin at once; an unknown or missing one is classic (no attribute)', () => {
  assert.equal(load({ stored: 'teen' }).attrs['data-skin'], 'teen');
  for (const s of [null, 'evil"><x', 'classic']) { const r = load({ stored: s }); assert.equal(r.attrs['data-skin'], undefined, String(s)); assert.equal(r.PASkin.current(), 'classic'); }
  assert.equal(load({ blocked: true }).PASkin.current(), 'classic', 'blocked storage: the default look, no throw');
});

test('PASkin: a tap on the row applies, keeps the id on the device, marks the button and pushes to the app frame', () => {
  const r = load(); r.PASkin.mount();
  assert.match(r.row.html, /data-skin="kids"/); assert.equal((r.row.html.match(/<button /g) || []).length, 5);
  r.row.click({ target: { closest: () => r.buttons[1] } });
  assert.equal(r.attrs['data-skin'], 'kids'); assert.equal(r.store.pa_skin, 'kids'); assert.deepEqual(r.pushes, [false]);
  assert.equal(r.buttons[1].a['aria-pressed'], 'true'); assert.equal(r.buttons[0].a['aria-pressed'], 'false');
  assert.equal(r.PASkin.set('nope'), false, 'an unknown id is refused'); assert.equal(r.attrs['data-skin'], 'kids');
  r.PASkin.set('classic'); assert.equal(r.attrs['data-skin'], undefined, 'classic removes the attribute');
  r.listeners.storage({ key: 'pa_skin', newValue: 'pro' }); assert.equal(r.attrs['data-skin'], 'pro', 'another tab chose: this one follows');
});

test('PASkin: blocked storage still applies the tapped skin for this visit', () => {
  const r = load({ blocked: true }); r.PASkin.mount();
  assert.equal(r.PASkin.set('young'), true); assert.equal(r.attrs['data-skin'], 'young');
});
