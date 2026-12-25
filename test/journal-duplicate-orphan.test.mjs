import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('a failed index update tombstones the saved duplicate instead of orphaning it',async()=>{
  const src=fs.readFileSync(new URL('../web/journal-books.inline.html',import.meta.url),'utf8');
  const notices=[];
  const ctx={window:{},Date,paNotice:m=>notices.push(m),
    PANote:{duplicateNotebook:raw=>({id:'copy1',created:1,updated:2,pages:[{}]})},
    PANoteBook:{marksOf:()=>[]}};
  const duplicateEntry=vm.runInNewContext(src.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
    .replace('window.PAJournalBooks={attach,catalog,key,year};','return duplicateEntry;'),ctx);
  const source={id:'a'};
  const writes=[];
  const c={state:{entries:[source]},ready:()=>true,pad:{flush:async()=>({ok:true})},flushIndex:async()=>({ok:true}),
    readEntry:async()=>({id:'a',pages:[{}]}),displayTitle:()=>'T',previewOf:()=>'',
    writeNote:async(id,nb)=>{ writes.push([id,nb]); return {ok:true}; },
    writeIndex:async()=>({ok:false,error:'down'}),open:async()=>{ throw new Error('must not open'); }};
  await duplicateEntry(c)('a');
  assert.deepEqual(c.state.entries,[source]);
  assert.equal(writes.length,2);
  assert.equal(writes[1][0],'copy1');
  assert.equal(writes[1][1].deleted,true);
  assert.equal(notices.length,1);
});
