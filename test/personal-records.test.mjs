import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT} from './helpers-app.mjs';
import {startLaneServer,MEMBER_TOKEN} from './helpers-agent-lane.mjs';
import {api} from './helpers-web.mjs';
import {rmTemp} from './helpers-tmp.mjs';
import {appDataFile} from '../lib/appdata.mjs';
import {personalRecords,walkingWeek,walkingGoal,visitSummary} from '../lib/personal-records.mjs';

const today='2026-12-30';
const record=(type,props)=>({type,date:today,source:'Me',...props});
const walk=(minutes,date=today)=>record('walk',{minutes,date});
const goal=minutes=>record('goal',{minutes});
const report=(value,date=today,unit='mg/L')=>record('report',{name:'Marker',date,value,unit,range:'1–20',source:'Private lab'});
function account(t) {
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'elf-records-'));
  t.after(()=>rmTemp(ws));
  const list=()=>personalRecords(ws,{op:'list',today});
  const call=(op,data={})=>personalRecords(ws,{op,today,version:list().version,...data});
  const save=record=>call('save',{record});
  return {ws,list,call,save,file:path.join(ws,'elf-records.json')};
}

test('weekly totals follow local calendar days, including over New Year, and follow corrections after reopening', t=>{
  const {ws,list,call,save}=account(t);
  assert.equal(list().week.goal,null);
  assert.equal(walkingGoal(ws),null);
  const entries=[goal(150),walk(20,'2026-12-28'),walk(30),walk(15,'2027-01-03'),walk(50,'2027-01-04')];
  const first=call('import',{records:entries});
  assert.equal(first.week.start,'2026-12-28');
  assert.equal(first.week.end,'2027-01-03');
  assert.equal(first.week.total,65);
  assert.equal(first.week.remaining,85);
  assert.deepEqual(first.week.days.map(d=>d.minutes),[20,null,30,null,null,null,15]);
  assert.equal(walkingWeek(ws,'2027-01-04').total,50);
  const again=call('import',{records:entries});
  assert.equal(again.duplicates,5);
  assert.deepEqual(again.records,first.records);
  assert.equal(again.version,first.version);
  const correction=first.records.find(r=>r.minutes===30);
  assert.equal(save({...correction,minutes:25}).week.total,60);
  assert.equal(list().records.find(r=>r.id===correction.id).revision,2);
  assert.equal(call('delete',{id:first.records.find(r=>r.minutes===15).id}).week.total,45);
  save(goal(40));
  assert.equal(list().records.filter(r=>r.type==='goal').length,1);
  const w=walkingWeek(ws,today);
  assert.equal(w.goal,40);
  assert.deepEqual(walkingGoal(ws),{date:today,minutes:40});
  assert.equal(w.total,45);
  assert.equal(w.remaining,0);
  assert.equal(walkingWeek(ws,'2026-03-08').start,'2026-03-02');
});

test('reviewed summary cites only reports and questions with exact decimal changes. Corrections invalidate the prior version',t=>{
  const {ws,list,call,save}=account(t);
  assert.equal(visitSummary(ws),null);
  const older=report('13.10','2026-12-09');
  const result=call('import',{records:[older,report('12.8'),record('question',{text:'Repeat the test?'}),record('suggestion',{text:'Private AI reply'}),record('note',{text:'Private observations'})]});
  const s=visitSummary(ws);
  assert.deepEqual(s,result.summary);
  assert.match(s.text,/2026-12-09 · Marker: 13\.10 mg\/L \(range 1–20\)/);
  assert.match(s.text,/2026-12-30 · Marker: 12\.8 mg\/L/);
  assert.match(s.text,/Change: -0\.3 mg\/L/);
  assert.match(s.text,/Question: Repeat the test\?/);
  assert.doesNotMatch(s.text,/Private/);
  assert.equal(s.refs.length,3);
  for (const [i,id] of s.refs.entries()) {
    const r=result.records.find(r=>r.id===id);
    assert.ok(s.text.includes('['+(i+1)+'] '+r.date));
  }
  const latest=result.records.find(r=>r.value==='12.8');
  save(walk(15));
  assert.equal(list().summary.revision,s.revision);
  assert.doesNotMatch(JSON.stringify(walkingWeek(ws,today)),/Private|Marker|mg\/L|Repeat/);
  const corrected=save({...latest,value:'23.1'}).summary;
  assert.notEqual(corrected.revision,s.revision);
  assert.match(corrected.text,/Change: \+10 mg\/L/);
  assert.doesNotMatch(corrected.text,/12\.8/);
  call('delete',{id:latest.id});
  assert.doesNotMatch(visitSummary(ws).text,/Change|23\.1/);
});

test('avoid comparisons across units and ambiguous dates, bound the outgoing text and count omitted records',t=>{
  const {call,save}=account(t);
  save(report('100','2026-11-10','g/L'));
  const mixed=save(report('5')).summary;
  assert.match(mixed.text,/Different units/);
  assert.doesNotMatch(mixed.text,/Change:/);
  const conflict=save(report('6')).summary;
  assert.match(conflict.text,/Multiple results/);
  assert.doesNotMatch(conflict.text,/Change:/);
  const many=Array.from({length:18},(_,i)=>record('question',{text:i+'?'+'a'.repeat(380)}));
  const s=call('import',{records:many}).summary;
  assert.ok(s.text.length<=1600);
  assert.equal((s.text.match(/\[\d+\]/g)||[]).length,s.refs.length);
  assert.ok(s.text.endsWith('Other records omitted: '+(21-s.refs.length)));
});

test('an invalid import writes nothing. Stale updates, unknown IDs and account mixups cannot overwrite records',t=>{
  const a=account(t), b=account(t);
  const version=b.list().version;
  for (const bad of [walk(0),walk(1441),walk(0.5),walk(1,'2026-02-29'),goal(-1),report('NaN'),report('10\n42'),record('note',{text:' '}),record('unknown',{})]) {
    assert.equal(a.call('import',{records:[goal(150),bad]}).ok,false);
    assert.equal(fs.existsSync(a.file),false);
  }
  assert.equal(a.call('save',{version,record:goal(200)}).ok,false);
  const s=a.save(report('12'));
  assert.equal(b.save(s.records[0]).ok,false);
  assert.equal(b.call('delete',{id:s.records[0].id}).ok,false);
  assert.equal(b.list().summary,null);
  assert.deepEqual(b.list().records,[]);
  assert.equal(a.save(goal(90)).week.goal,90);
  assert.equal(a.call('save',{version:s.version,record:goal(120)}).ok,false);
  assert.equal(a.list().week.goal,90);
  assert.equal(appDataFile(a.ws,'elf-records.json'),null);
  assert.equal(appDataFile(a.ws,'data/generated/../../elf-records.json'),null);
  assert.equal(b.call('list',{workspace:a.ws}).summary,null);
});

test('fail closed on corrupt files and linked stores, never replace unreadable originals',t=>{
  const {ws,list,file}=account(t);
  for (const contents of ['{','{}','{"v":1,"records":[null],"taskWeeks":[]}']) {
    fs.writeFileSync(file,contents);
    assert.throws(list,{code:'file_unreadable'});
    assert.throws(()=>visitSummary(ws),{code:'file_unreadable'});
    assert.equal(fs.readFileSync(file,'utf8'),contents);
  }
  if (process.platform!=='win32') {
    fs.unlinkSync(file);
    const other=account(t);
    other.save(report('8'));
    fs.symlinkSync(other.file,file);
    assert.throws(list,/Unsafe/);
  }
});

test('only explicit approval adds the displayed task, once per week even if completed or removed',t=>{
  const {ws,save,call,list}=account(t), other=account(t);
  const dir=path.join(ws,'apps','tasks'), file=path.join(ws,'data','tasks','tasks.md');
  const first=save(walk(15));
  assert.equal(fs.existsSync(file),false);
  assert.throws(()=>call('task'),/Tasks/);
  fs.mkdirSync(dir,{recursive:true});
  fs.copyFileSync(path.join(ROOT,'workspace','apps','tasks','index.html'),path.join(dir,'index.html'));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const prior='## Today\n- [x] Prior';
  fs.writeFileSync(file,prior);
  const reviewed=first.week.suggestion;
  assert.equal(call('task',{title:'Not the suggestion'}).week.taskAdded,true);
  assert.equal(call('task').week.taskAdded,true);
  assert.equal(fs.readFileSync(file,'utf8'),prior+'\n- [ ] '+reviewed+'\n');
  fs.writeFileSync(file,prior);
  call('task');
  assert.equal(fs.readFileSync(file,'utf8'),prior);
  assert.equal(list().week.taskAdded,true);
  assert.equal(other.list().week.taskAdded,false);
  assert.equal(call('list',{today:'2027-01-04'}).week.taskAdded,false);
});

test('the authenticated records route refuses app writes, data URLs and attachment aliases, and isolates members', async t=>{
  const s=await startLaneServer();
  t.after(async()=>{await s.stop();rmTemp(s.root);});
  const post=(body,headers={})=>api(s.port,'/api/personal-records',{method:'POST',headers,body:JSON.stringify(body)});
  const member={authorization:'Bearer '+MEMBER_TOKEN}, app={'x-superelf-origin':'app'};
  assert.equal((await post({op:'list'},{authorization:'Bearer invalid'})).status,401);
  assert.equal((await post({op:'list'},app)).status,403);
  const first=await post({op:'list'});
  assert.equal(first.headers.get('cache-control'),'no-store');
  const {version}=await first.json();
  const save={op:'save',record:report('23.6'),version,today};
  assert.equal((await post(save,app)).status,403);
  const mine=await (await post(save)).json();
  assert.match(mine.summary.text,/23\.6/);
  const theirs=await (await post({op:'list'},member)).json();
  assert.deepEqual(theirs.records,[]);
  assert.equal(theirs.summary,null);
  assert.equal((await post({...save,version:mine.version},member)).status,400);
  assert.equal((await post({op:'delete',id:mine.records[0].id,version:theirs.version},member)).status,400);
  assert.deepEqual((await (await post({op:'list'})).json()).records,mine.records);
  const file='elf-records.json', aliases=[file,'%65lf-records.json',file+'.bak','elf-memory.json','elf-connections.json'];
  if (process.platform!=='win32') {
    fs.symlinkSync(file,path.join(s.root,'workspace','alternate.json'));
    aliases.push('alternate.json');
  }
  for (const alias of aliases) {
    const r=await api(s.port,'/api/data/'+alias);
    assert.equal(r.status,403,alias);
    assert.doesNotMatch(await r.text(),/23\.6/);
  }
  const message=s.tag('records');
  await s.chat({message,attachments:[{path:file}]});
  const [run]=s.spawns(message);
  assert.match(run.stdin,/attached file.*not found/);
  assert.doesNotMatch(run.stdin,/elf-records\.json|23\.6/);
});
