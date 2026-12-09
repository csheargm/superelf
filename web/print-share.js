/* ══ PA_PRINT_SHARE_BEGIN — web/print-share.js, inlined into the shell at its marker (lib/shellhtml.mjs
   SHELL_PARTS). test/print-share.test.mjs runs pdfFromJpegs in Node; test/print-share-e2e.test.mjs
   drives the whole flow in WebKit. ══ */
// PRINT ON A PHONE OR TABLET = SHARE A PDF · 在手机/平板上打印 = 分享 PDF (owner 2026-12-09, Phase 1).
// window.print() on iOS, home-screen web apps included, is unreliable: it returns at once and often
// no dialog follows (see printShown in web/index.html). The iOS Share sheet is reliable and offers
// Print, Save to Files and AirDrop. So on a touch device that can share files, kind:'print' builds a
// PDF from the pages the app ALREADY rendered (web/print-ui.inline.html renderNote, the pad's own
// printPage: no second renderer, R3) and hands it to navigator.share.
// share() needs a fresh user tap. The render and two message hops usually spend it, so a refused
// share (NotAllowedError) asks for ONE tap, "已准备好 · Ready", and shares inside that tap.
// printShare → a reply for the app, or null: "not here, use the print path" (desktop, no share with
// files, or a share that failed for a reason other than the person cancelling).
const PRINT_SHARE_PT_W=595.28;   // A4 width in PDF points; the height follows each page's own aspect (no crop, no band)
const PRINT_SHARE_JPEG_Q=0.92;   // guessed: ink on white shows no visible ringing at this quality on a 300dpi page
// One PDF, one JPEG image per page (DCTDecode: the JPEG bytes go in as they are, so no PDF library).
function pdfFromJpegs(imgs){
  const enc=new TextEncoder(), parts=[], offs=[]; let len=0;
  const put=(x)=>{ const b=typeof x==='string'?enc.encode(x):x; parts.push(b); len+=b.length; };
  const obj=(n,body)=>{ offs[n]=len; put(n+' 0 obj\n'); for(const b of body) put(b); put('\nendobj\n'); };
  const n=imgs.length, kids=[];
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  for(let i=0;i<n;i++) kids.push((3+i*3)+' 0 R');
  obj(1,['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2,['<< /Type /Pages /Count '+n+' /Kids ['+kids.join(' ')+'] >>']);
  imgs.forEach((im,i)=>{
    const p=3+i*3, w=PRINT_SHARE_PT_W, h=+(w*im.h/im.w).toFixed(2);
    const draw='q '+w+' 0 0 '+h+' 0 0 cm /Im0 Do Q';
    obj(p,['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /XObject << /Im0 '+(p+2)+' 0 R >> >> /Contents '+(p+1)+' 0 R >>']);
    obj(p+1,['<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream']);
    obj(p+2,['<< /Type /XObject /Subtype /Image /Width '+im.w+' /Height '+im.h+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+im.bytes.length+' >>\nstream\n',im.bytes,'\nendstream']);
  });
  const xref=len, total=3+n*3;
  let x='xref\n0 '+total+'\n0000000000 65535 f \n';
  for(let i=1;i<total;i++) x+=String(offs[i]).padStart(10,'0')+' 00000 n \n';
  put(x+'trailer\n<< /Size '+total+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return parts;
}
// The app's PNG pages → JPEG bytes (PDF embeds JPEG as is; PNG would need re-encoding of raw pixels).
async function printShareJpegs(pages){
  const out=[];
  for(const pg of pages){
    const img=new Image(); img.src=pg.png;
    await img.decode();
    const c=document.createElement('canvas'); c.width=img.naturalWidth; c.height=img.naturalHeight;
    const ctx=c.getContext('2d'); if(!ctx) throw new Error('no 2d context for the PDF page');
    ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height); ctx.drawImage(img,0,0);   // JPEG has no alpha: white, not black
    const blob=await new Promise((res)=>c.toBlob(res,'image/jpeg',PRINT_SHARE_JPEG_Q));
    if(!blob) throw new Error('could not encode a PDF page');
    out.push({w:c.width,h:c.height,bytes:new Uint8Array(await blob.arrayBuffer())});
    c.width=c.height=1;   // release the backing store before the next page
  }
  return out;
}
const PRINT_SHARE_CANCELLED={ok:false,code:'cancelled',error:'已取消打印 · print cancelled'};
async function printShare(pages,title){
  // A touch screen that can share files: iPhone, iPad (and Android). Desktop keeps the print dialog.
  if(!(navigator.maxTouchPoints>0)||typeof navigator.canShare!=='function'||typeof navigator.share!=='function') return null;
  let file;
  try{
    const name=(String(title||'').replace(/[\\/:*?"<>|\n\r]+/g,' ').trim().slice(0,60)||'note')+'.pdf';
    file=new File(pdfFromJpegs(await printShareJpegs(pages)),name,{type:'application/pdf'});
  }catch(_){ return null; /* the PDF could not be built: the print path below still tries, and reports its own failure (R5) */ }
  const data={files:[file],title:String(title||'')};
  if(!navigator.canShare({files:[file]})) return null;
  const settle=async(p)=>{
    try{ await p; return {ok:true,via:'share'}; }
    catch(err){ return err&&err.name==='AbortError'?PRINT_SHARE_CANCELLED:(err&&err.name==='NotAllowedError'?'gesture':null); }
  };
  let r=await settle(navigator.share(data));
  if(r!=='gesture') return r;
  // The tap that started this was spent on the render: ask for one more and share inside it.
  let p=Promise.reject(Object.assign(new Error('no share'),{name:'NotAllowedError'}));
  p.catch(()=>{ /* replaced or settled below; never an unhandled rejection */ });
  const go=await askConfirm('笔记已准备好，可打印或保存 · Your note is ready to print or save','已准备好 · Ready',
    ()=>{ try{ p=navigator.share(data); }catch(err){ p=Promise.reject(err); } });
  if(!go) return PRINT_SHARE_CANCELLED;
  r=await settle(p);
  return r==='gesture'?null:r;
}
/* ══ PA_PRINT_SHARE_END ══ */
