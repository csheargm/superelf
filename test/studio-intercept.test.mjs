// Nightly review 2026-12-30. Two Studio faults a member met:
// 1. the home box sent any request that began with create/build/make and merely MENTIONED an app to Studio, so an
//    ordinary chat request ("make a list of app ideas") never reached chat;
// 2. the Studio preview was built with two of the steps an installed app page gets, so a draft could fail its checks
//    for a part (PALang, PANet, the theme, PAPdf's library) that works once installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const ENTRY = fs.readFileSync(path.join(ROOT, 'web', 'elf-memory-entry.js'), 'utf8');
const SHELL = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
const WEB = fs.readFileSync(path.join(ROOT, 'web.mjs'), 'utf8');

function rule() {
  const from = ENTRY.indexOf('const BUILD_APP_EN='), to = ENTRY.indexOf('async function showElfMemory(');
  assert.ok(from > 0 && to > from, 'the rule sits above its one caller path');
  return vm.runInNewContext(ENTRY.slice(from, to) + ';asksToBuildApp');
}

test('a request to build an app opens Studio', () => {
  const asks = rule();
  for (const q of ['Create a practice timer app', 'please build me a habit tracker app', 'Make a shopping list app',
    'build an app for tracking chores', 'make an app that lists my ideas', '创建一个记账应用', '请做一个待办清单应用', '开发一个喝水提醒app',
    'Create a practice timer app.', 'make a habit app called Streak', 'build a chores app with reminders', '做一个记账应用，用来记录开销', '做一个应用程序',
    'Build an app without ads', 'Build a timer app please', 'make a chores app but keep it simple', '做一个记账应用支持导出', '做一个打卡应用并提醒我',
    'make an app please', 'create an app like Notion', 'make a quiz app about the Bible', 'build a budgeting app in dark mode',
    'create an app I can use to log meals', '做一个打卡app吧', '做一个番茄钟应用好吗', '做一个应用记录体重']) {
    assert.equal(asks(q), true, q);
  }
});

test('a chat request that only mentions an app stays in chat', () => {
  const asks = rule();
  for (const q of ['make a list of app ideas', 'Create names for my app', 'make a summary about the Notes app',
    'build a plan for my app launch', 'make app ideas', 'Make a note. The app was slow today', 'make a list of apps',
    'make a reminder in the Notes app', 'create a task in the Tasks app', 'Make a note that the app crashed', 'make sure the app works',
    'make my app faster', 'make the Bible app open faster', 'make a to-do list using the Notes app', 'create a poem with the word app',
    '做饭的应用有哪些', '做什么应用好', '做完作业后打开应用', '创建一个提醒在笔记应用里', '做一下应用的总结', '做一个应用的logo', '做应用难吗',
    '做一份关于应用的清单', '创建一份应用想法清单', '做一个应用名字列表', '做个总结，应用今天很慢', 'What app should I make?',
    // Nightly review 2026-12-31: something ABOUT an app is not a request to build one.
    'make an app tutorial', 'create app documentation', 'build an app guide for my mum', 'Make a walking app tutorial',
    'create an app review checklist', 'make an app comparison', 'create an app store description', 'build an app launch plan',
    '做一个应用教程', '创建一个应用文档', '做一个记账应用教程', '做一个app使用说明', '开发一个应用介绍页面']) {
    assert.equal(asks(q), false, q);
  }
});

test('the home box asks the one rule, and only for a signed-in member with no attachment', () => {
  assert.match(SHELL, /if\(ROLE==='member' && !attachments\.length && !PAHome\.guest\(\) && asksToBuildApp\(q\)\)\{/);
  assert.equal(/\(\?:create\|build\|make\)/.test(SHELL), false, 'no second copy of the wording check in the shell (R3)');
});

test('the Studio preview is built by the same assembly as an installed app page', () => {
  assert.match(WEB, /preview:html=>buildAppHtml\(html,\{limit:previewLimit\}\)/, 'the preview keeps its size limit');
  const send = WEB.slice(WEB.indexOf('function sendAppHtml('));
  assert.match(send.slice(0, send.indexOf('\n}')), /html = buildAppHtml\(html, \{ bilingual, csp: /);
  const build = WEB.slice(WEB.indexOf('function buildAppHtml('));
  const body = build.slice(0, build.indexOf('\n}'));
  const rest = WEB.replace(body, '').replace(/function (?:withAppRuntime|expandComponents)\(html/g, '');   // the definitions are not calls
  for (const step of ['withAppRuntime(html)', 'expandComponents(html', 'expandPdfVendor(html', 'PA_PREFS_SNIPPET(']) {
    assert.ok(body.includes(step), step + ' is a step of the one assembly');
    assert.equal(rest.includes(step), false, step + ' runs nowhere else, so no page is built from part of the steps');
  }
});
