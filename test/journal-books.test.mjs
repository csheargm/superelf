import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const window={};
for(const module of ['journal-books','note-yearbook','note-book']){
  const src=fs.readFileSync(new URL('../web/'+module+'.inline.html',import.meta.url),'utf8');
  vm.runInNewContext(src.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1],{window,Date});
}
const {PAJournalBooks:books,PAYearBook:days,PANoteBook:pages}=window;
const year=new Date().getFullYear();
const rows=Object.freeze([
  Object.freeze({id:'dec',created:new Date(year-1,11,31,23,59).getTime(),pc:110}),
  Object.freeze({id:'jan',created:new Date(year,0,1).getTime(),pc:2}),
]);
test('the new annual book appears without creating entries or changing older years',()=>{
  const shelf=books.catalog(rows.slice(0,1),[]);
  assert.equal(shelf.counts.get(String(year)),0);
  assert.equal(shelf.counts.get(String(year-1)),1);
  assert.equal(days.step(rows,'dec',1,Date.now()),null);
  assert.equal(days.step(rows,'jan',-1,Date.now()),null);
  assert.equal(books.key({updated:rows[0].created}),String(year-1));
});
test('a named journal spans New Year in both the page counter and navigation',()=>{
  const named=rows.map(row=>({...row,journal:'Ideas'}));
  const shelf=books.catalog([...rows,...named],['Ideas','Travel']);
  assert.equal(shelf.counts.get('j:Ideas'),2);
  assert.equal(shelf.counts.get('j:Travel'),0);
  assert.equal(shelf.counts.get(String(year)),1);
  assert.equal(days.step(named,'dec',1,Date.now()).id,'jan');
  assert.equal(days.pagesBefore(named,'jan',Date.now()),110);
  assert.equal(pages.yearBook(named,{...named[1],page:0,pages:2,bms:[]}).total,112);
});

test('offline journal names differing only in case share one cover and both entries',()=>{
  const shelf=books.catalog([{journal:'ideas'},{journal:'Ideas'}],['Ideas','ideas']);
  assert.equal(shelf.custom.length,1);
  assert.equal(shelf.counts.get('j:Ideas'),2);
});

test('a neighboring page is remembered by entry ID even when timestamps match',()=>{
  const src=fs.readFileSync(new URL('../web/journal-books.inline.html',import.meta.url),'utf8');
  const navigation=vm.runInNewContext(src.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
    .replace('window.PAJournalBooks={attach,catalog,key,year};','return navigation;'),{window:{},Date});
  const entries=['a','b'].map(id=>({id,created:rows[1].created,journal:'Ideas'}));
  const nav=navigation({state:{entries},current:()=>entries[0],nearby:d=>d===1?{id:'b'}:null,
    pad:{scroll:{position:()=>({d:1,i:2,created:entries[0].created})}}});
  nav.remember(entries[0]);
  const saved=nav.places.get('j:ideas');
  assert.equal(saved.id,'b');
  assert.equal(saved.page,2);
});
