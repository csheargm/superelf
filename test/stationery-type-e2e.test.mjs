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
