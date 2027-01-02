import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
import { saveJournal } from '../lib/assistant-journal.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { htmlToText, isNotebook } from '../lib/note-index.mjs';
import { localDateStr } from '../lib/schedule.mjs';

function fixture(t) {
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'elf-journal-'));
  t.after(()=>rmTemp(workspace));
  const user={status:'active',role:'member',workspace};
  const dir=path.join(workspace,'data','notes');
  const index=path.join(dir,'journal.json');
  const entry=id=>path.join(dir,'entry-'+id+'.json');
  return {user,dir,index,entry,rows:()=>readNoteJson(index).entries};
}
test('direct Journal saves private, editable PANote text, with literal markup and one entry on retry',t=>{
  const {user,index,rows,entry}=fixture(t);
  const text='晨读\n<img src="x"> & a short reflection', date='2028-02-29';
  const args={text,date};
  const before=Date.now();
  assert.deepEqual(saveJournal(user,args),{ok:true,date});
  const first=fs.readFileSync(index,'utf8');
  assert.deepEqual(saveJournal(user,{...args,text:text.replace('\n','\r\n')}),{ok:true,date});
  assert.equal(fs.readFileSync(index,'utf8'),first);
  const [row]=rows();
  assert.equal(row.derived,'晨读');
  assert.equal(localDateStr(new Date(row.created)),date);
  const note=readNoteJson(entry(row.id));
  assert.ok(isNotebook(note));
  assert.ok(!note.pages[0].pageHtml.includes('<img'));
  assert.equal(htmlToText(note.pages[0].pageHtml),text);
  assert.equal(saveJournal(user,{text:'Today'}).date,localDateStr(new Date()));
  const [today,old]=rows();
  assert.ok(today.created>=before && today.created<=Date.now());
  assert.deepEqual(old,row);
  assert.deepEqual(readNoteJson(entry(row.id)),note);
  fs.unlinkSync(entry(row.id));
  assert.equal(saveJournal(user,args).ok,false);
});
test('invalid input, account overrides and non-private accounts leave Journal untouched',t=>{
  const {user,dir}=fixture(t);
  const text='test';
  for (const args of [null,{}, {text:' '},{text:'x'.repeat(8001)},{text:'a\0b'},{text,date:'2027-02-29'},
    {text,date:5},{text,id:'existing'},{text,workspace:'other'},{text,share:true}])
    assert.equal(saveJournal(user,args).ok,false);
  for (const deny of [{demo:true},{status:'disabled'},{role:'guest'}])
    assert.equal(saveJournal({...user,...deny},{text}).ok,false);
  assert.equal(fs.existsSync(dir),false);
});
test('never replace an unreadable index or strand an unimported legacy notebook',t=>{
  const {user,dir,index}=fixture(t);
  fs.mkdirSync(dir,{recursive:true});
  for (const data of ['{','{}','null','{"entries":"bad"}']) {
    fs.writeFileSync(index,data);
    assert.equal(saveJournal(user,{text:'test'}).ok,false);
    assert.equal(fs.readFileSync(index,'utf8'),data);
    assert.deepEqual(fs.readdirSync(dir),['journal.json']);
  }
  fs.unlinkSync(index);
  fs.writeFileSync(path.join(dir,'notebook.json'),'{}');
  assert.equal(saveJournal(user,{text:'test'}).ok,false);
  assert.deepEqual(fs.readdirSync(dir),['notebook.json']);
});
test('a linked Journal cannot write to another account',{skip:skipIf(process.platform==='win32','posix-only','symlink privileges')},t=>{
  const a=fixture(t), b=fixture(t);
  fs.mkdirSync(path.dirname(a.dir));
  fs.mkdirSync(b.dir,{recursive:true});
  fs.symlinkSync(b.dir,a.dir);
  assert.equal(saveJournal(a.user,{text:'test'}).ok,false);
  assert.deepEqual(fs.readdirSync(b.dir),[]);
});
test('a failed list publication leaves no unlisted private entry behind',t=>{
  const {user,index,dir}=fixture(t);
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===index) throw new Error('disk full');
    return rename(from,to);
  });
  assert.equal(saveJournal(user,{text:'Do not leave an orphan'}).ok,false);
  assert.deepEqual(fs.readdirSync(dir),[]);
});
// Nightly review 2026-12-31: noon UTC is already the next calendar day east of UTC+11.
test('a dated entry stays on its own calendar day in every time zone the node can run in',t=>{
  const {user,rows}=fixture(t);
  const zone=process.env.TZ;
  t.after(()=>{ if (zone===undefined) delete process.env.TZ; else process.env.TZ=zone; });
  const zones=['Pacific/Auckland','Pacific/Kiritimati','Pacific/Tongatapu','Etc/GMT+12','Pacific/Pago_Pago','UTC','America/Los_Angeles'];
  process.env.TZ='Pacific/Apia';
  assert.equal(saveJournal(user,{text:'A day Samoa skipped',date:'2011-12-30'}).ok,false,'never saved under another day');
  zones.forEach((name,i)=>{
    process.env.TZ=name;
    // Summer and winter, so both sides of a daylight-saving change are covered.
    for (const date of ['2027-01-15','2027-07-15']) {
      assert.deepEqual(saveJournal(user,{text:'Entry '+i+' '+date,date}),{ok:true,date});
      assert.equal(localDateStr(new Date(rows()[0].created)),date,name+' '+date);
    }
  });
});

test('Journal media is private, bounded and validated before creating an entry',async t=>{
  const a=fixture(t), b=fixture(t);
  const {appendJournal,readJournal}=await import('../lib/assistant-entries.mjs');
  const text='On the path', photoBase64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  for(const extra of [{links:'javascript:alert(1)'},{links:'https://name:secret@example.org/'},
    {links:'https://example.org/" onclick="bad'},{photoBase64:'not a file'},{photoBase64:'data:image/png;base64,'+photoBase64},
    {photoBase64:photoBase64.slice(0,36)},{photoBase64:'a'.repeat(6000000)},{path:'uploads/another.jpg'}]){
    assert.equal(saveJournal(a.user,{text,...extra}).ok,false);
  }
  assert.equal(fs.existsSync(a.index),false);
  const args={text,photoBase64};
  const {id}=saveJournal(a.user,args,{includeId:true});
  assert.ok(id);
  const pg=readNoteJson(a.entry(id)).pages[0];
  assert.deepEqual(pg.images[0].photoStyle,{frame:'instant',edge:'tape',caption:text});
  const file=path.join(a.user.workspace,pg.images[0].path);
  assert.equal(fs.readFileSync(file).toString('base64'),photoBase64);
  const append={...args,id,requestId:'same-photo',photoCaption:'A pine cone'};
  assert.throws(()=>appendJournal(b.user,append));
  assert.equal(fs.existsSync(path.join(b.user.workspace,'uploads')),false);
  assert.throws(()=>appendJournal(a.user,{...append,revision:'stale'}));
  assert.equal(fs.readdirSync(path.dirname(file)).length,1);
  appendJournal(a.user,append);
  assert.deepEqual(readNoteJson(a.entry(id)).pages.at(-1).images[0].photoStyle,{frame:'instant',edge:'tape',caption:'A pine cone'});
  assert.throws(()=>appendJournal(a.user,{...append,photoCaption:'Different'}));
  assert.throws(()=>appendJournal(a.user,{...append,links:'https://example.org/'}));
  assert.equal(fs.readdirSync(path.dirname(file)).length,2);
  assert.equal(readJournal(a.user,{id}).text,text+'\n'+text);
});
