// 中文-first invariant (owner rule, 2026-11 sweep): every user-visible bilingual pair reads
// "中文 · English", never "English · 中文". This scans the shipped UI source (web/, the lib
// *-ui modules, the shipped apps) for a string literal or HTML text node whose clause is
// Latin text, then " · ", then Chinese — the English-first order.
//
// KNOWN LIMITS (a regex scan, not a parser): it sees only pairs joined by " · " inside ONE
// literal on ONE line. It misses pairs split across concatenations ('Save' + ' · ' + zh),
// across elements (<b>Save</b> <i>保存</i>), other joiners ("Save 保存", "Save / 保存"), and
// strings built at run time. Comment lines are skipped; a quote inside a trailing comment
// can still confuse it. Server-side lib text (reports, emails, error bodies) is out of its
// scope. Its pinned cases below prove it catches the forms it claims, and the allowlist
// names every deliberate English-first string with its reason.
//
// ENGLISH-FIRST APPS: an app may declare "langFirst": "en" in its meta.json (English-first by its
// author's choice). Its pairs are then held to the mirror rule: every pair reads "English · 中文",
// and a 中文-first pair in it fails, so the app never mixes orders. Any other langFirst value fails.
// An app with no declaration is held to 中文 first like the rest of the UI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_APPS = new Set(['church', 'rise']);   // not part of this sweep (owner-managed apps)
const HAN = /[一-鿿]/;
const CJK = /[　-〿㐀-鿿＀-￯]/;
const LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`|>[^<>\n]+</g;
const CLAUSE_SEP = /(?: — | – |: |\. |; |\\n|。|\(|\))/;
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*|<!--)/;

// Deliberate English-first strings: each reads a format already stored in users' data.
const ALLOW = [
  /LEGACY_TXT=/,                                   // web/summary-title: old stored labels, read only
  /LEGACY_FIRST_LINE=/,                            // web/drawer-summary: old stored first line, read only
  /oldTitle:'Summary · 总结 \{p\}'/,               // web/summary-title: pre-2026-11-11 label, read only
  /English-first "Summary · 总结/,                // web/summary-title: the comment naming that legacy label
  /stationery · 信纸/,                             // web/stationery-studio: a gloss inside an English prompt to the model
  /name:'AI · 科技 · Tesla FSD'/,
  /^\s*(?:briefingRetainDays|briefingEmail|postcode|country):\(v\)=>/,   // web/offline-prefs.js OPF_FIELD_RULES: the node's own refusal words (web.mjs PUT /api/profile), pinned equal by test/offline-prefs-writer.test.mjs; they flip with the node (docs/TODO.md)
  /^const SYSTEM='You are a study buddy for a college student/,   // smart-notebook: its prompt to the model, not UI text
  /const READOUT=/,                              // web/ink-anchor: a debug readout of "word 词" labels, not pairs                  // daily-digest: a topic name, not an EN/中文 pair
];

// One clause is English-first when its head (before the first " · ") has Latin letters and no
// CJK at all, and its tail has Chinese.
export function englishFirst(clause) {
  const i = clause.indexOf(' · ');
  if (i < 0) return false;
  const head = clause.slice(0, i), tail = clause.slice(i + 3);
  return /[A-Za-z]{2}/.test(head) && !CJK.test(head) && !/['"`]/.test(head) && HAN.test(tail.split(' · ')[0]);
}

// The mirror, for an app that declares English first: a Chinese head, then a Latin tail with no CJK.
export function zhFirst(clause) {
  const i = clause.indexOf(' · ');
  if (i < 0) return false;
  const head = clause.slice(0, i), tail = clause.slice(i + 3).split(' · ')[0];
  return HAN.test(head) && !/['"`]/.test(head) && /[A-Za-z]{2}/.test(tail) && !CJK.test(tail);
}

// first: the order the line's app declares ('zh' unless its meta.json says "langFirst": "en").
export function scanLine(line, first = 'zh') {
  if (COMMENT_LINE.test(line) || ALLOW.some((re) => re.test(line))) return [];
  const wrong = first === 'en' ? zhFirst : englishFirst;
  const hits = [];
  for (const lit of line.match(LITERAL) || []) {
    if (!lit.includes(' · ') || !HAN.test(lit)) continue;
    for (const clause of lit.slice(1, -1).split(CLAUSE_SEP)) {
      const c = clause.replace(/^\s*(?:· )?/, '');
      if (wrong(c)) hits.push(c.trim());
    }
  }
  return hits;
}

function codeFiles(top) {
  const out = [];
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) { for (const f of fs.readdirSync(p)) if (f !== 'node_modules') walk(path.join(p, f)); }
    else if (/\.(m?js|html)$/.test(p)) out.push(p);
  };
  walk(top);
  return out;
}

// An app's declared order: 'en' when its meta.json says "langFirst": "en", else 'zh'. Any other value throws.
export function langFirstOf(appDir) {
  const f = path.join(appDir, 'meta.json');
  if (!fs.existsSync(f)) return 'zh';
  const v = JSON.parse(fs.readFileSync(f, 'utf8')).langFirst;
  if (v === undefined) return 'zh';
  if (v !== 'en') throw new Error(`${f}: langFirst must be "en" or absent, got ${JSON.stringify(v)}`);
  return 'en';
}

// Every wrong-order pair in one app folder, held to the order its meta.json declares.
export function appHits(appDir) {
  const first = langFirstOf(appDir), found = [];
  for (const file of codeFiles(appDir)) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      for (const hit of scanLine(line, first)) found.push(`${path.relative(appDir, file) || path.basename(file)}:${i + 1}: ${hit}`);
    });
  }
  return found;
}

function sources() {
  const out = [], apps = [];
  const walk = (p) => out.push(...codeFiles(p));
  walk(path.join(ROOT, 'web'));
  for (const f of fs.readdirSync(path.join(ROOT, 'lib'))) if (/-ui\.mjs$/.test(f)) out.push(path.join(ROOT, 'lib', f));
  // shared-apps/ is left out: a shelf copy is a hashed, versioned snapshot (meta.json manifest), changed
  // only by promoting its workspace app, so its strings follow on the next promotion.
  for (const base of ['workspace/apps', 'workspace.example/apps']) {
    const dir = path.join(ROOT, base);
    if (!fs.existsSync(dir)) continue;
    for (const app of fs.readdirSync(dir)) if (!SKIP_APPS.has(app)) apps.push(path.join(dir, app));
  }
  return { files: out, apps };
}

test('the scanner catches the English-first forms it claims (pinned cases)', () => {
  assert.deepEqual(scanLine(`  label:'Save · 保存',`), ['Save · 保存']);
  assert.deepEqual(scanLine('<button>Cancel · 取消</button>'), ['Cancel · 取消']);
  assert.deepEqual(scanLine(`t='Microphone blocked · 麦克风被阻止 — turn it on · 请开启'`), ['Microphone blocked · 麦克风被阻止', 'turn it on · 请开启']);
  assert.deepEqual(scanLine('x=`${n} selected · 已选 ${n}`'), ['${n} selected · 已选 ${n}']);
});

test('the scanner passes 中文-first pairs, comments and the allowlist', () => {
  assert.deepEqual(scanLine(`  label:'保存 · Save',`), []);
  assert.deepEqual(scanLine('<button>取消 · Cancel</button>'), []);
  assert.deepEqual(scanLine(`t='麦克风被阻止 · Microphone blocked — 请开启 · turn it on'`), []);
  assert.deepEqual(scanLine(`  // the old 'Save · 保存' label`), []);
  assert.deepEqual(scanLine(`  oldTitle:'Summary · 总结 {p}' });`), []);
  assert.deepEqual(scanLine(`t='打印 PDF · Print PDF'`), [], 'a Chinese head with a Latin word is still 中文 first');
});

// A throwaway app folder: meta (or none) and one index.html line.
function tmpApp(meta, line) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-first-'));
  if (meta) fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, 'index.html'), line + '\n');
  return dir;
}

test('an app is held to the order its meta.json declares', (t) => {
  const dirs = [];
  t.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  const app = (meta, line) => { const d = tmpApp(meta, line); dirs.push(d); return d; };
  const EN = `say('Make a notebook first · 请先新建笔记本');`, ZH = `say('请先新建笔记本 · Make a notebook first');`;
  assert.equal(appHits(app(null, EN)).length, 1, 'no meta.json: an English-first pair still fails');
  assert.equal(appHits(app({ title: 'X' }, EN)).length, 1, 'no declaration: an English-first pair still fails');
  assert.deepEqual(appHits(app({ title: 'X', langFirst: 'en' }, EN)), [], 'declared English first: English-first pairs pass');
  assert.equal(appHits(app({ title: 'X', langFirst: 'en' }, EN + ' ' + ZH)).length, 1, 'declared English first: a 中文-first pair fails (no mixed orders)');
  assert.throws(() => appHits(app({ title: 'X', langFirst: 'fr' }, EN)), /langFirst must be "en"/, 'an unknown value fails');
  assert.deepEqual(scanLine(ZH, 'en'), ['请先新建笔记本 · Make a notebook first']);
  assert.deepEqual(scanLine(`t='打印 PDF · Print PDF'`, 'en'), ['打印 PDF · Print PDF'], 'a Chinese head with a Latin word is 中文 first');
});

test('every bilingual pair in the shipped UI reads 中文 first (or English first in an app that declares it)', () => {
  const { files, apps } = sources(), found = [];
  for (const file of files) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      for (const hit of scanLine(line)) found.push(`${path.relative(ROOT, file)}:${i + 1}: ${hit}`);
    });
  }
  for (const dir of apps) for (const hit of appHits(dir)) found.push(`${path.relative(ROOT, dir)}/${hit}`);
  assert.deepEqual(found, [], `Pairs in the wrong order (write them "中文 · English", or "English · 中文" in an app whose meta.json has "langFirst": "en"):\n${found.join('\n')}`);
});

// The shell composer placeholder is the first text a user reads (triage 2026-11-23). A bilingual
// placeholder="EN · 中文" is already caught above (an attribute value is a "..." literal). KNOWN LIMIT:
// English-ONLY placeholders are not scanned — many app inputs ("e.g. 95", "Add task…") are English
// only by design today; this pins the shell's one.
test('the shell composer placeholder reads 中文 first', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const ph = html.match(/<input id="box"[^>]*placeholder="([^"]*)"/)?.[1];
  assert.ok(ph, 'the #box input has a placeholder');
  assert.match(ph, /^[一-鿿]/, `starts with Chinese: ${ph}`);
});
