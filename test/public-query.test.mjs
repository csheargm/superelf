import test from 'node:test';
import assert from 'node:assert/strict';
import { publicQuery } from '../lib/public-query.mjs';

function check(raw, expected) {
  const displayed = publicQuery(raw);
  assert.equal(displayed, expected);
  assert.equal(publicQuery(displayed), displayed, 'the approved preview is unchanged on the server');
}

test('obvious identifiers are removed before confirming a search', () => {
  const q = 'What helps with sleep?';
  for (const prefix of [
    'Jane Doe, Dr. Ava J. Rivera, My name is Mia Brown.',
    'My name is Ana Gómez. Élodie Gagné, Dr. O’Neil.',
    'mia+health@example.test +1 (415) 555-'+'0101 ext 444',
    '123 '+'Oak Lane, Apt 5A, North Beach, CA 94101-2000',
    'DOB: 1990-02-10', // label remains
    'February 10th, 1990, 2/10/1990',
    'SSN 000-00-'+'0000, MRN: a947p, ID #56A, passport AB12345',
    'https://example.org/private?token=abc www.example.test 192.0.2.1',
    'workspace/uploads/health.png /Users/name/report.docx',
    'Ｍｉａ＠ｅｘａｍｐｌｅ．ｔｅｓｔ ＋１（４１５）５５５－０１０１',
    'user\u200b@example.test @myhandle',
  ]) check(prefix+' '+q, prefix.startsWith('DOB') ? 'DOB: '+q : q);
});

test('Chinese name, address, mobile number, identity and birth date', () => {
  const q = '如何改善睡眠?';
  check('我叫张三，上海市中山路128号3栋201室，13800000000，'+q, q);
  check('姓名：王小明，身份证号：11010119900101123X，1990年1月1日。'+q, q);
});

test('pasted inline attachments, binary files and truncated attachment bodies never become search terms', () => {
  const q = 'Does exercise improve sleep?';
  for (const suffix of [
    '<attachment name="test.txt">private\ntext\n</attachment>',
    '[Attached file: private.jpg — saved to workspace/uploads/private.jpg. Use the Read tool to view it.]',
    '<ATTACHMENT name="sensitive.csv">private',
  ]) {
    check(q+'\n\n'+suffix, q);
    check(suffix, '');
  }
});

test('ordinary questions, measurements, dates of general interest and references stay useful', () => {
  for (const q of ['What is the meaning of Romans 8:28?', 'How does running 5 km affect a 120/80 reading?',
    'How did the US economy change in 2020?', 'What is the unit of pressure in N/m²?', '如何改善运动后睡眠质量?']) check(q,q);
  check('  Why\n   exercise?  ', 'Why exercise?');
  for (const input of [null, {}, 'a'.repeat(4001), ' +1 (415) 555-'+'0101', 'name@example.test']) check(input,'');
});
