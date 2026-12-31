import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {skip,setup,teardown,newContext,openJournal} from './helpers-note-link.mjs';

before(async()=>{await setup({slugs:['notes'],from:path.join('workspace','apps','notes')});});
after(teardown);

test('[webkit-ci] native title and subtitle stay centered in a stationery preview and PANote print',{skip},async()=>{
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true});
  try {
    const frame=await openJournal(await ctx.newPage());
    const positions=await frame.evaluate(async()=>{
      const S=PAStationery;
      const svg='<svg viewBox="0 0 816 1056">'+
        '<text x="408" y="58" font-size="30" font-weight="bold" text-anchor="middle" fill="#185030">THE WINTER FAMILY</text>'+
        '<text x="408" y="88" font-size="22" text-anchor="middle" fill="#801225">圣诞节 · Christmas</text>'+
        '<rect width="816" height="1056" fill="#ffffff"/></svg>';
      const t={id:'native-type',name:'Winter',group:'stationery',audience:'any',safe:{x:80,y:100,w:656,h:860},svg};
      const checked=S.validTemplate(t);
      if(!checked.ok) throw Error(checked.reason);
      const preview=await S.thumb(checked.tpl,408);
      S.bundle([t]);
      const note=pad.printFor({id:'winter',template:'plain',stationery:{source:'bundled',id:t.id},pages:[{strokes:[],images:[]}]});
      await note.printPrime();
      const print=document.createElement('canvas');
      print.width=note.printInfo().width; print.height=print.width*1056/816;
      note.printPage(0,print.getContext('2d'),1,print.height,'#ffffff');
      return [preview,print].map(canvas=>{
        const w=canvas.width,h=Math.round(w*100/816);
        const pixels=canvas.getContext('2d').getImageData(0,0,w,h).data;
        return [true,false].map(green=>{
          let left=w,right=-1;
          for(let i=0;i<pixels.length;i+=4){
            if(pixels[i+3]<50||(pixels[i+1]-pixels[i])*(green?1:-1)<20) continue;
            const x=i/4%w; left=Math.min(left,x);right=Math.max(right,x);
          }
          return {center:(left+right)/2/w,width:(right-left)/w};
        });
      });
    });
    for(const sheet of positions) for(const line of sheet){
      assert.ok(line.width>0.1 && line.width<0.81,JSON.stringify(positions));
      assert.ok(Math.abs(line.center-.5)<.012,JSON.stringify(positions));
    }
  } finally {await ctx.close();}
});

test('[webkit-ci] opt-in visual check sends only a template raster, keeps titles and offers undo',{skip},async()=>{
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true});
  try {
    const frame=await openJournal(await ctx.newPage());
    const result=await frame.evaluate(async()=>{
      PAChat.lanes=()=>[{id:'vision',provider:'ollama',vision:true,label:'Visual'}];
      const host=document.createElement('div'), list=document.createElement('div');
      host.append(list); document.body.append(host);
      const calls=[],uploads=[],saved=[];
      const svg='<svg viewBox="0 0 816 1056"><rect width="100" height="100" fill="#ff0000"/>'+
        '<text x="360" y="60" font-size="24" text-anchor="middle" fill="#185030">FAMILY</text></svg>';
      let revision=svg.replace('360','408');
      const studio={
        ai:async(message,o)=>{
          calls.push({model:o.designModel,path:o.attachments?.[0]?.path,hasSvg:message.includes('FAMILY'),prior:o.convoId});
          return {ok:true,text:o.attachments?revision:svg,convoId:'first'};
        },
        upload:async file=>{
          const {canvas}=await PAPhoto.toCanvas(file,1056);
          const pixel=(x,y)=>[...canvas.getContext('2d').getImageData(x,y,1,1).data];
          uploads.push([file.name,canvas.width,canvas.height,pixel(25,25),pixel(400,400)]);
          return {ok:true,path:'uploads/layout.png'};
        },
        store:{saveMine:async t=>{saved.push(t.svg);return {ok:true};}}
      };
      PAStationeryPicker.mount(list,{current:()=>null,choose(){},studio});
      const get=sel=>host.querySelector(sel);
      get('.pst-tools button').click();
      const button=get('.pst-ai button'), undo=get('.pst-original');
      async function generate(){
        get('textarea').value='a title';
        button.click();
        for(let i=0;i<200&&button.disabled;i++) await new Promise(r=>setTimeout(r,10));
        if(button.disabled) throw Error('still busy');
        return undo.style.display!=='none';
      }
      const optedOut=await generate();
      get('.pst-review').click();
      const corrected=await generate();
      undo.click(); get('.pst-draft .pst-row button').click();
      await new Promise(r=>setTimeout(r,10));
      revision=revision.replace('FAMILY','OTHER');
      const changedTitle=await generate();
      return {optedOut,corrected,changedTitle,calls,uploads,saved};
    });
    assert.deepEqual(result.uploads,Array(2).fill(['layout.png',816,1056,[255,0,0,255],[255,255,255,255]]));
    assert.equal(result.calls.length,5);
    assert.equal(result.calls[2].model,'vision');
    assert.equal(result.calls[2].prior,undefined);
    assert.ok(result.calls[2].hasSvg);
    assert.equal(result.calls[2].path,'uploads/layout.png');
    assert.equal(result.optedOut,false);
    assert.equal(result.corrected,true);
    assert.match(result.saved[0],/x="360"/);
    assert.equal(result.changedTitle,false);
  } finally {await ctx.close();}
});

test('[webkit-ci] review art paints both margins and keeps the whole writing area clear',{skip},async t=>{
  const ctx=await newContext();
  t.after(()=>ctx.close());
  const frame=await openJournal(await ctx.newPage());
  const styles=await frame.evaluate(async()=>{
    const S=PAStationery,canvas=document.createElement('canvas');
    canvas.width=816; canvas.height=1056;
    const ctx=canvas.getContext('2d',{willReadFrequently:true}),results={};
    for(const tpl of S.list().filter(d=>d.source==='bundled'&&d.id.startsWith('review-'))){
      if(!await S.prime(tpl)||!S.paint(ctx,tpl,{w:816,h:1056})) throw Error(tpl.id);
      const {x,y,w,h}=tpl.safe;
      const paper=ctx.getImageData(408,528,1,1).data;
      const hasArt=(left,top,width,height)=>ctx.getImageData(left,top,width,height).data.some((v,i)=>v!==paper[i%4]);
      results[tpl.id]=[hasArt(0,0,816,y),hasArt(x,y,w,h),hasArt(0,y+h,816,1056-y-h)];
      ctx.clearRect(0,0,816,1056);
    }
    return results;
  });
  for(const style of ['sunrise','ink','garden','light','travel','winter']){
    assert.deepEqual(styles['review-'+style],[true,false,true],style);
  }
});
