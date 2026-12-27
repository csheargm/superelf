import test from 'node:test';
import assert from 'node:assert/strict';
import { startTemplate, finishTemplate, templateInfo } from '../lib/template-jobs.mjs';
import { createTurnStops } from '../lib/turn-stop.mjs';

const user = { id: 'a' }, family = { id: 'b' };
const id = 'a'.repeat(24), name = 'Evening';
const body = { app:'notes', oneShot:true, templateJob:{ id, name } };

test('only a new one-shot design can continue without a connection', () => {
  for (const change of [{oneShot:false}, {edit:'notes'}, {app:''}, {convoId:'abc123'}, {templateJob:{id:'bad'}}]) {
    assert.equal(startTemplate({...body,...change}, user, createTurnStops()),null);
  }
});

test('the same job id cannot cancel or acknowledge another account or app', async t => {
  const stops = createTurnStops(), job = startTemplate(body, user, stops);
  t.after(job.end);
  const cancel = {app:'notes',id,cancel:true};
  await finishTemplate(cancel, family, stops);
  await finishTemplate({...cancel,app:'bible'}, user, stops);
  assert.equal(job.cancel.signal.aborted,false);
  const c = {id:'abc123',app:'notes',templateJob:{...job.info,answer:1}};
  const ack = (who,app) => finishTemplate({...templateInfo(c),app},who,stops,(_,fn)=>fn(),u=>u===user?c:null,()=>{});
  assert.equal((await ack(family,'notes')).ok,false);
  assert.equal((await ack(user,'bible')).ok,false);
  assert.equal(templateInfo(c).state,'ready');
  assert.equal((await ack(user,'notes')).ok,true);
  assert.equal(templateInfo(c),null);
});

test('an abandoned design has a bounded lifetime', t => {
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const stops = createTurnStops(), job = startTemplate(body, user, stops);
  assert.equal(templateInfo({templateJob:job.info}).state,'running');
  t.mock.timers.tick(301000);
  assert.equal(job.cancel.signal.aborted,true);
  assert.equal(templateInfo({templateJob:job.info}).state,'failed');
  job.end();
  assert.equal(stops.size(),0);
});
