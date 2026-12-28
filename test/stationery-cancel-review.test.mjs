// Cancelling during the automatic layout review must end the server template job:
// complete()'s abort listener is already gone by then, so the picker has to do it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../web/stationery-picker.inline.html', import.meta.url), 'utf8');

test('picker cancels the template job when aborted during layout review', () => {
  const halt = src.match(/const halt=\(abort\)=>\{[^\n]*/)[0];
  assert.match(halt, /abort&&ac&&reviewJob/);
  assert.match(halt, /finishTemplate\(reviewJob,true\)/);
  assert.ok(halt.indexOf('finishTemplate') < halt.indexOf('ac.abort()'));
  const review = src.indexOf('checking=true; tick();');
  const cleared = src.indexOf('if(my===tok) reviewJob=null;');
  assert.ok(review > 0 && src.slice(review, review + 120).includes('reviewJob=job&&r.convoId'));
  assert.ok(cleared > review, 'the review job is released once the review ends');
  assert.ok(cleared < src.indexOf('await save(false,job)'));
});
