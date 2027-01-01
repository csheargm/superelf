// Scheduled separately from web startup. Run on the owner's Mac:
// node tools/journal-ink.mjs ssh -T HOST docker exec -i CONTAINER node tools/journal-ink.mjs --serve DATA_ROOT [IANA_ZONE]
// The private node chooses listed owner pages. The pipe carries one page of ink at
// a time, never names, filenames, photos, credentials or another account's notes.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {ocrInk, OCR_UNAVAILABLE} from '../lib/note-ocr.mjs';

const lines=stream=>createInterface({input:stream,crlfDelay:Infinity})[Symbol.asyncIterator]();

async function serve(root,zone){
  const {loadConfig}=await import('../lib/config.mjs');
  const {journalPaths}=await import('../lib/assistant-entries.mjs');
  const {ensureIndexed,saveIndex}=await import('../lib/note-search.mjs');
  const {startOcrWorker,workerIdle,ocrWork}=await import('../lib/note-ocr-queue.mjs');
  const cfg=await loadConfig(root,{readOnly:true});
  const owners=cfg.users.filter(u=>u.role==='owner' && u.status==='active' && !u.demo);
  if(owners.length!==1) throw Error('Expected one active private owner');
  const user=owners[0], ws=user.workspace, inkPaths=journalPaths(user);
  if(!inkPaths.size) return;
  const {index}=ensureIndexed(ws,'notes');
  // The server can be on UTC while the owner's Journal uses local calendar days.
  if(zone && index.journalZone!==zone){
    index.journalZone=new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;
    saveIndex(ws,'notes',index);
  }
  if(!ocrWork(index,inkPaths).length) return;
  const replies=lines(process.stdin);
  try{
    const ocr={async ocrInk(strokes){
      process.stdout.write(JSON.stringify(strokes)+'\n');
      const reply=await replies.next();
      if(reply.done) throw Error('Recognition disconnected');
      const out=JSON.parse(reply.value);
      return out.ok ? out : {ok:false,code:OCR_UNAVAILABLE,error:'Retry recognition later'};
    }};
    startOcrWorker(ws,'notes',{inkPaths,ocr,onError:()=>{process.exitCode=1;}});
    await workerIdle();
  }finally{
    await replies.return();
    process.stdin.pause();
  }
}

async function recognize(args){
  const child=spawn('ssh',args,{stdio:['pipe','pipe','inherit'],env:{
    HOME:process.env.HOME,PATH:process.env.PATH,SSH_AUTH_SOCK:process.env.SSH_AUTH_SOCK
  }});
  const done=new Promise(resolve=>{
    child.once('error',()=>resolve(1));
    child.once('close',code=>resolve(code));
  });
  child.stdin.on('error',()=>{process.exitCode=1;});
  let pages=0;
  try{
    for await(const line of lines(child.stdout)){
      const result=await ocrInk(JSON.parse(line));
      child.stdin.write(JSON.stringify(result.ok?result:{ok:false})+'\n');
      if(result.ok) pages++;
    }
    if(await done!==0) throw Error('Worker failed');
    if(pages) console.log('Handwritten pages processed:',pages);
  }finally{child.stdin.end();child.kill();}
}

const [command,...args]=process.argv.slice(2);
try{
  if(command==='--serve') await serve(...args);
  else if(command==='ssh' && args.length) await recognize(args);
  else throw Error('Missing worker command');
}catch{
  // Never echo a failed message or subprocess arguments.
  console.error('Journal recognition interrupted. Retry on next run.');
  process.exitCode=1;
}
