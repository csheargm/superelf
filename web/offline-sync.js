/* ══ PA_SYNC_BEGIN ══ */
// PASync — the drain of the on-device write queue（重连同步）, docs/plans/offline-first.md §3.
// Runs on the browser's `online` event, when the page becomes visible, on PAUpdate's cadence
// (UPDATE_POLL_MS, web/update.js) and on a tap of the state line; once at boot. One drain at a
// time. Calls during a drain return 'running' and request one more pass over the queue.
// Sequence: /api/build reachable (the real signal: the `online` event fires before any node
// answered) → the queue's rows for the signed-in user, in seq order, the LAST text per path →
// entry-*.json before the rest (journal.json names pages the node must already hold) → per path
// the node's current file → rule A (web/offline-merge.js) against the base this device read before
// it went away → POST → on 200 the path's rows go and the mirror row is the posted text; a 4xx/5xx
// stops the drain, keeps every row and puts the node's sentence on the line (R5); a network
// failure stops it quietly (the count stays: still away). While it runs, PAUpdate's shellBusy
// reads inFlight() so the shell never reloads under a drain.
// Before the POST the exact outgoing text is written to the mirror row as `prepared`: a drain cut
// off after the node committed but before the cleanup (a reload, a crash) leaves the row, and the
// next drain finds its own text on the node — then nothing is merged or posted again (a second
// merge would mint a second conflict copy), only the cleanup runs (review finding 1).
// A path whose mirror row is no longer `queued` was saved online since (the node holds newer
// text): its rows are dropped without a POST. Only write()'s online save clears the flag — an online
// read of a queued path answers the mirror and leaves the row (web/offline-client.js read()).
const offIsEntry=(p)=>/(^|\/)entry-[^/]+\.json$/.test(p);
const offDataPath=(slug,path)=>'data/'+slug+'/'+path;   // the broker's appData namespace (web/index.html) for a row that names its slug
// The last row per path, entries first, seq order within (rows come sorted by seq).
function syncOrder(rows){
  const last=new Map(); for(const r of rows) last.set(offKey(r.uid,r.slug,r.path),r);
  return [...last.values()].sort((a,b)=>(offIsEntry(a.path)?0:1)-(offIsEntry(b.path)?0:1)||a.seq-b.seq);
}
// deps: db → PAOffline.db (null: nothing to drain); uid(); now(); reachable() → /api/build answered (PAOrigin: public, else the home name);
// read(slug,path) → the broker's relay reply for GET /api/data; post(slug,path,text) → the relay
// reply for POST /api/save-data; merge(localText,remoteText,baseText) → mergeOffline; state(patch) →
// PAOffline.syncState; onTrigger(fn) → wires the events that call fn (null in tests).
function makeSync(d){
  let running=false, requested=false, cancelRetry;
  // 'online' can precede the first usable route. Only a queued, unreachable drain gets
  // a short retry window. A fresh trigger takes over and re-reads the latest draft.
  const retryMs=[1000,3000,10000,30000];
  const log=[];   // what the last drain did, per path (status(), the hand proof in session 4)
  const sameFile=(row)=>(r)=>offKey(r.uid,r.slug,r.path)===offKey(row.uid,row.slug,row.path);
  const recount=async(patch)=>d.state({...patch,pending:await d.db.count(OFF_WRITES)});
  const dropRows=async(batch)=>{ for(const r of batch) await d.db.del(OFF_WRITES,r.seq); };
  // → 'ok' | 'deferred' | 'failed' | 'unreachable'
  async function syncPath(row,batch){
    const key=offKey(row.uid,row.slug,row.path), file=await d.db.get(OFF_FILES,key);
    if(file&&!file.queued){ await dropRows(batch); log.push({path:row.path,did:'superseded'}); return 'ok'; }
    // The queue snapshot predates the reachability check. Leave a newer revision
    // for the next drain. Older installations have no seq on their mirror rows.
    if(file&&file.seq!=null&&file.seq!==row.seq) return 'deferred';
    const unchanged=(cur)=>file?cur&&cur.queued&&cur.seq===file.seq&&cur.ts===file.ts&&cur.text===file.text:!cur;
    const remote=await d.read(row.slug,row.path);
    if(!remote.ok&&remote.code==='network') return 'unreachable';
    if(!remote.ok&&remote.code!=='not-found'){ d.state({sync:'',fail:remote.error||remote.code}); return 'failed'; }
    let text=row.text, did='sent';
    const committed=remote.ok&&file&&file.prepared!=null&&remote.text===file.prepared;   // the last drain's POST reached the node; its cleanup did not
    if(committed){ text=file.prepared; did='committed'; }
    // Markdown uses the whole-file local-write rule. Never feed it to the
    // JSON notebook merger, even if a previous upload just created the file.
    else if(remote.ok&&!row.path.endsWith('.md')){
      let m; try{ m=d.merge(row.text,remote.text,file&&file.base!=null?file.base:null); }
      catch(err){ d.state({sync:'',fail:offMsg(err)}); return 'failed'; }   // a file neither side can read: not guessed at (R5)
      if(m.merged){ text=m.text; did='merged'+(m.copies?' ('+m.copies+' copy)':''); }
    }
    if(!committed){
      // Compare and prepare in one transaction, including edits made during GET.
      const prepared=await d.db.update(OFF_FILES,key,(cur)=>unchanged(cur)?
        {...(cur||row),key,queued:true,prepared:text}:undefined);
      if(!prepared) return 'deferred';
      const r=await d.post(row.slug,row.path,text);
      if(!r?.ok){
        if(r?.code==='network') return 'unreachable';
        // A definite refusal cannot have committed. Retain the draft, but
        // don't treat it as an ambiguous upload on the next online save.
        if(r?.status>=400&&r.status<500) await d.db.update(OFF_FILES,key,cur=>{
          if(!unchanged(cur)||cur.prepared!==text) return;
          const {prepared,...pending}=cur;
          // A direct retry is safe only when it cannot erase unseen server
          // edits. Otherwise retain the merge and surface the refusal until sync.
          if(cur.nodeMoved||(remote.ok&&remote.text!==cur.base&&remote.text!==row.text)){   // nodeMoved: a read saw the node change while this POST was out (web/offline-client.js read)
            return {...pending,needsMerge:true,refusal:{ok:false,status:r.status,code:r.code,error:r.error}};
          }
          return {...pending,needsMerge:false,direct:true};   // the node was seen unchanged: the next foreground save may POST (web/offline-client.js write)
        });
        d.state({sync:'',fail:r?.error||r?.code||'无回复 · no reply'});
        return 'failed';
      }
    }
    await d.db.update(OFF_FILES,key,(cur)=>{
      if(!cur||!cur.queued) return; // a later online save owns the mirror
      if(unchanged(cur)||(!file&&cur.seq===row.seq)){
        const warm={key,uid:row.uid,slug:row.slug,path:row.path,text,bytes:offBytes(text),ts:d.now(),queued:false,base:null};
        if(text!==row.text) warm.mergeSeq=row.seq;
        return warm;
      }
      // offQueueDraft incorporated this upload's local input. Remote-only
      // pages in the POST still need to be merged into the next draft.
      const {prepared:_p,...rest}=cur;
      return {...rest,base:row.text};
    });
    await dropRows(batch); log.push({path:row.path,did}); await recount({});
    return 'ok';
  }
  // → 'running' | 'no-db' | 'empty' | 'unreachable' | 'failed' | 'drained' | 'deferred' | 'error'
  async function drainOnce(){
    const uid=d.uid();
    const rows=(await d.db.all(OFF_WRITES)).filter((r)=>r.uid===uid).sort((a,b)=>a.seq-b.seq);
    if(!rows.length){ d.state({sync:'',fail:''}); return 'empty'; }
    if(!(await d.reachable())) return 'unreachable';
    d.state({net:'online',sync:'syncing',fail:''}); log.length=0;
    for(const row of syncOrder(rows)){
      const res=await offWithWriter(offKey(row.uid,row.slug,row.path),
        ()=>syncPath(row,rows.filter(sameFile(row))),()=>'deferred');
      if(res==='unreachable'){ d.state({net:'offline',sync:''}); return res; }
      // Don't publish journal.json ahead of an entry we just deferred.
      if(res==='deferred'){ await recount({sync:''}); return res; }
      if(res!=='ok') return res;
    }
    await recount({sync:'',fail:''}); return 'drained';
  }
  async function drain(attempt=0){
    if(running){ requested=true; return 'running'; }
    if(!d.db) return 'no-db';
    cancelRetry?.(); cancelRetry=null;
    const uid=d.uid();
    running=true;
    try{
      // A save during GET or POST can land after the queue snapshot. Coalesce
      // its triggers, but leave failures visible until the next fresh trigger.
      let result='empty';
      do{
        requested=false;
        const pass=await drainOnce();
        if(pass==='unreachable'&&attempt<retryMs.length&&d.retry){
          cancelRetry=d.retry(()=>uid===d.uid()&&drain(attempt+1),retryMs[attempt]);
        }
        if(pass==='failed'||pass==='unreachable') return pass;
        if(pass!=='empty') result=pass;
      }while(requested);
      return result;
    }
    catch(err){ d.state({sync:'',fail:offMsg(err)}); return 'error'; }   // a store that failed mid-drain: on the line, rows kept
    finally{ running=false; }
  }
  if(d.onTrigger) d.onTrigger(drain);
  return { drain, inFlight:()=>running, status:()=>({running,log:log.slice()}) };
}
const PASync=makeSync({
  db:PAOffline.db, uid:()=>UID, now:()=>Date.now(),
  reachable:()=>PAOrigin.reachable(),   // /api/build on the public name, else the home name with the same build (web/offline-origin.js): never from a cache
  read:(slug,path)=>relayCall(dataReadUrl(offDataPath(slug,path)),undefined,'text','text'),
  post:(slug,path,text)=>relayCall('/api/save-data',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:offDataPath(slug,path),data:text})},'raw'),
  merge:mergeOffline, state:PAOffline.syncState,
  retry:(fn,ms)=>{
    const active=()=>document.visibilityState==='visible'&&window.navigator?.onLine===true;
    if(!active()) return;
    const timer=setTimeout(()=>{ if(active()) fn(); },ms);
    return ()=>clearTimeout(timer);
  },
  onTrigger:(fn)=>{
    window.addEventListener('online',()=>fn());
    document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') fn(); });
    setInterval(()=>{ if(document.visibilityState==='visible') fn(); },UPDATE_POLL_MS);   // PAUpdate's cadence (web/update.js)
    document.addEventListener('click',(e)=>{ if(e.target&&e.target.id==='offLine') fn(); });   // the line itself: tap to retry
  },
});
/* ══ PA_SYNC_END ══ */
