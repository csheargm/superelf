// 页面剪贴板 · The advanced-pages clipboard (PANoteWriting.pages in web/note-writing.inline.html), run as shipped
// against a stand-in dialog. Duplicate must leave a pending page copy or cut exactly as it was.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src=fs.readFileSync(new URL('../web/note-writing.inline.html',import.meta.url),'utf8');

// One notebook of three pages and the dialog the user presses, with only what pages() reads from the DOM.
function journal(){
  const window={}, shown={dialog:null};
  const document={body:{append:d=>{ shown.dialog=d; }}, createElement(){
    const input={valueAsNumber:NaN, reportValidity:()=>Number.isInteger(input.valueAsNumber)};
    const d={open:false, inert:false, html:'', querySelector:()=>input,
      showModal(){ d.open=true; }, close(){ d.open=false; d.onclose?.(); }, remove(){ shown.dialog=null; },
      set innerHTML(html){ d.html=html; input.valueAsNumber=+html.match(/<input[^>]* value="(\d+)"/)[1]; }};
    return d;
  }};
  vm.runInNewContext(src.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1],{window,document});
  let minted=0;
  const sheet=(id,text)=>({id,pageHtml:'<div>'+text+'</div>',images:[],strokes:[{id:'s-'+id,p:[[0.1,0.1,0.5]]}]});
  const nb={template:'ruled',bgColor:'#f8eed9',pages:[sheet('a','A'),sheet('b','B'),sheet('c','C')]}, said=[];
  const j={nb, said, cur:0};
  const tools=window.PANoteWriting.pages({
    paperOf:(pg,book)=>pg.paper||book,
    freshPage:()=>({id:'new'+(minted++),pageHtml:'',images:[],strokes:[]}), mint:x=>({...x,id:'mint'+(minted++)}),
    flash:text=>said.push(text), current:()=>({nb,index:j.cur,pg:nb.pages[j.cur]}), busy:()=>false,
    flushSave:async()=>({ok:true}), apply:async index=>{ j.cur=index; return {ok:true}; }});
  // Open the dialog on the current page and press one button; `at` is the 1-based "insert at page" field.
  j.press=async(name,at)=>{
    tools.open();
    const d=shown.dialog;
    if(at) d.querySelector().valueAsNumber=at;
    await d.onclick({target:{closest:()=>({value:name})}});
  };
  j.pasteOffered=()=>{ tools.open(); const d=shown.dialog, on=!/value="paste" disabled/.test(d.html); d.close(); return on; };
  j.texts=()=>nb.pages.map(p=>p.pageHtml.replace(/<\/?div>/g,''));
  return j;
}

test('page copy freezes inherited paper, duplicate and paste never share stationery',async()=>{
  const j=journal(), {nb}=j;
  nb.stationery={id:'sprig',fade:0.3};
  await j.press('copy');
  nb.stationery.fade=0.8;
  j.cur=1;
  const other=nb.pages[1];
  other.paper={template:'plain',bgColor:'#ffffff',stationery:{id:'stars',fade:0.4}};
  other.paperAt=10;
  await j.press('duplicate');
  const dup=nb.pages[j.cur];
  assert.deepEqual(JSON.parse(JSON.stringify(dup.paper)),other.paper);
  assert.ok(dup.paperAt>other.paperAt);
  dup.paper.stationery.fade=1;
  assert.equal(other.paper.stationery.fade,0.4);
  await j.press('paste');
  const paste=nb.pages[j.cur];
  assert.deepEqual(JSON.parse(JSON.stringify(paste.paper)),{template:'ruled',bgColor:'#f8eed9',stationery:{id:'sprig',fade:0.3}});
  assert.ok(paste.paperAt>0);
  paste.paper.stationery.fade=1;
  await j.press('paste');
  assert.equal(nb.pages[j.cur].paper.stationery.fade,0.3);
});

test('inserted blanks inherit adjacent paper, cut moves the original paper unchanged',async()=>{
  const j=journal(), {pages}=j.nb;
  pages[1].paper={template:'grid',bgColor:'#ddeeff'};
  pages[1].paperAt=71;
  await j.press('insert',3);
  assert.equal(pages[2].paper.template,'grid');
  assert.equal(pages[2].pageHtml,'');
  await j.press('insert',1);
  assert.equal(pages[0].paper.template,'ruled');
  j.cur=2;
  await j.press('cut');
  await j.press('paste',1);
  assert.equal(pages[0].id,'b');
  assert.equal(pages[0].paper.bgColor,'#ddeeff');
  assert.equal(pages[0].paperAt,71);
});

test('duplicating a page keeps a pending page copy: paste still inserts the copied page',async()=>{
  const j=journal();
  await j.press('copy');                       // page A is on the clipboard
  j.cur=1; await j.press('duplicate');         // duplicate page B
  assert.deepEqual(j.texts(),['A','B','B','C'],'CONTROL: the duplicate sits after its page');
  await j.press('paste',5);
  assert.deepEqual(j.texts(),['A','B','B','C','A'],'paste inserts the page that was copied, not the duplicated one');
  assert.equal(new Set(j.nb.pages.map(p=>p.id)).size,5,'every page has its own id');
});

test('duplicating a page keeps a pending page cut: paste still moves the cut page',async()=>{
  const j=journal();
  await j.press('cut');                        // page A waits to be moved
  j.cur=1; await j.press('duplicate');         // duplicate page B
  assert.deepEqual(j.texts(),['A','B','B','C'],'CONTROL: a cut removes nothing before the paste');
  await j.press('paste',5);
  assert.deepEqual(j.texts(),['B','B','C','A'],'the cut page moved to the end; no extra page was made');
  assert.equal(j.nb.pages[3].id,'a','the moved page is the same page, not a copy');
  assert.equal(j.pasteOffered(),false,'a finished move empties the clipboard');
});

// CONTROL: the behaviour the fix must not remove. With nothing pending, a duplicate can be pasted again.
test('with an empty clipboard a duplicated page is still offered for paste',async()=>{
  const j=journal();
  assert.equal(j.pasteOffered(),false,'CONTROL: nothing to paste at first');
  j.cur=1; await j.press('duplicate');
  assert.ok(j.said.some(t=>t.includes('Page duplicated')),j.said.join(' | '));
  assert.equal(j.pasteOffered(),true);
  await j.press('paste',1);
  assert.deepEqual(j.texts(),['B','A','B','B','C']);
});
