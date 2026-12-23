/* ══ PA_OFFLINE_BEGIN ══ */
const offReq=(r)=>new Promise((resolve,reject)=>{ r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error||new Error('IndexedDB request failed')); });
// The database, opened once (again after a failed open): get/put/add/del/all/count over its stores.
// name/version/upgrade default to this queue's; web/local-save.js opens its own database through it (R3).
const offUpgrade=(db)=>{
  if(!db.objectStoreNames.contains(OFF_WRITES)) db.createObjectStore(OFF_WRITES,{keyPath:'seq',autoIncrement:true});
  if(!db.objectStoreNames.contains(OFF_FILES)) db.createObjectStore(OFF_FILES,{keyPath:'key'}); };
const OFF_ENQUEUE_WAIT_MS=5000;   // guessed: five times the mirror lookup's own second (web/offline-client.js mirrorRow), for a store that is slow but alive
function offDb(idb,name=OFF_DB,version=OFF_DB_VERSION,upgrade=offUpgrade){
  let dbp=null;
  const open=()=>dbp||(dbp=new Promise((resolve,reject)=>{
    const r=idb.open(name,version);
    r.onupgradeneeded=()=>upgrade(r.result);
    // A newer tab's upgrade is never blocked by this one; and a closed connection is never used again: the next call
    // opens anew (or fails loudly at the open, where the caller's fallback runs) instead of throwing on every
    // transaction until a reload (nightly review 2026-12-13).
    r.onsuccess=()=>{ const db=r.result, drop=()=>{ dbp=null; }; db.onversionchange=()=>{ drop(); db.close(); }; db.onclose=drop; resolve(db); };
    r.onblocked=()=>{ dbp=null; reject(new Error('IndexedDB upgrade blocked by another open tab')); };   // an older tab holds it: the caller's fallback runs now, a later call retries (GPT r1)
    r.onerror=()=>{ dbp=null; reject(r.error||new Error('IndexedDB open failed')); };
  }));
  const run=async(store,mode,fn)=>{ const db=await open(); return offReq(fn(db.transaction(store,mode).objectStore(store))); };
  return { get:(s,k)=>run(s,'readonly',(o)=>o.get(k)), put:(s,v)=>run(s,'readwrite',(o)=>o.put(v)), add:(s,v)=>run(s,'readwrite',(o)=>o.add(v)),
    // Publish a write and its mirror together. A drain must never see half a save.
    // One deadline for the whole publish (R19): a store that gives no answer is a failure the caller reports, never a
    // hang. At the deadline the transaction is ABORTED, so a save answered "not kept" is never published later; an
    // abort that throws means the transaction already committed, and then the save answers as kept.
    // → the refusal the replaced row carried (web/offline-sync.js), or undefined.
    enqueue:(row,key,seen,busy)=>{
      let late=false, timer, tx;
      const work=(async()=>{
        const db=await open();
        if(late) throw new Error('Offline save aborted');
        return new Promise((resolve,reject)=>{
          let kept;
          tx=db.transaction([OFF_WRITES,OFF_FILES],'readwrite');
          tx.oncomplete=()=>resolve(kept);
          tx.onabort=()=>reject(tx.error||new Error('Offline save aborted'));
          const files=tx.objectStore(OFF_FILES), prev=files.get(key);
          prev.onsuccess=()=>{
            try{
              const prior=prev.result;
              const draft=offQueueDraft(row,prior,seen);
              kept=prior?.refusal;
              const added=tx.objectStore(OFF_WRITES).add({...draft,kind:'save-data'});
              added.onsuccess=()=>files.put({...draft,key,seq:added.result,queued:true,
                ...(prior?.refusal?{refusal:prior.refusal}:{}),
                needsMerge:!!(busy||offNeedsMerge(prior,seen)),base:offBaseOf(prior,seen)});
            }catch(err){ reject(err); tx.abort(); }
          };
        });
      })();
      const deadline=new Promise((_,reject)=>{ timer=setTimeout(()=>{
        late=true;
        try{ if(tx) tx.abort(); }catch(_){ return; /* already committed: `work` answers kept */ }
        reject(new Error('the device store gave no answer'));
      },OFF_ENQUEUE_WAIT_MS); });
      return Promise.race([work,deadline]).finally(()=>clearTimeout(timer));
    },
    del:(s,k)=>run(s,'readwrite',(o)=>o.delete(k)), all:(s)=>run(s,'readonly',(o)=>o.getAll()),
    // Rows whose key starts with `p` only (one note's rows): a read never loads every note's text.
    prefix:(s,p)=>run(s,'readonly',(o)=>o.getAll(typeof IDBKeyRange==='undefined'?undefined:IDBKeyRange.bound(p,p+'\uffff'))), count:(s,k)=>run(s,'readonly',(o)=>k===undefined?o.count():o.count(k)),   // k: the rows under that key (0 or 1), the value never read
    // Read-modify-write in ONE readwrite transaction (no save can land between the read and the write):
    // fn(row) → a row to put, null to delete, undefined to leave it. Resolves to what fn returned.
    update:async(s,k,fn)=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction(s,'readwrite'), store=tx.objectStore(s);
        let next;
        tx.oncomplete=()=>resolve(next);
        tx.onabort=()=>reject(tx.error||new Error('IndexedDB update aborted'));
        const read=store.get(k);
        read.onsuccess=()=>{
          try{
            next=fn(read.result);
            if(next===null) store.delete(k);
            else if(next!==undefined) store.put(next);
          }catch(err){ reject(err); tx.abort(); }
        };
      });
    }
  };
}

// A foreground POST and a drain both own the file until cleanup. A second
// editor can still save locally while the first request is outstanding.
const offWriters=new Set();
async function offWithWriter(key,run,busy){
  const locks=globalThis.navigator?.locks;
  if(locks) return locks.request('pa-offline/'+key,{ifAvailable:true},lock=>lock?run():busy());
  if(offWriters.has(key)) return busy();
  offWriters.add(key);
  try{ return await run(); }
  finally{ offWriters.delete(key); }
}

// Consolidate concurrent edits before appending a replacement queue row.
// The editor's snapshot is the common ancestor of the two local drafts.
// The queued base remains the last server version until the POST commits.
function offQueueDraft(row,prior,seen){
  if(!prior?.queued||row.path.endsWith('.md')||prior.text===seen||prior.text===row.text) return row;
  const text=mergeOffline(row.text,prior.text,seen??null).text;
  return {...row,text,bytes:offBytes(text)};
}

// Order GETs by dispatch, including when several start in the same clock tick.
let offLastRead=0;
function offReadOrder(){
  const clock=globalThis.performance;
  const now=clock?.timeOrigin!=null?clock.timeOrigin+clock.now():Date.now();
  offLastRead=Math.max(now,offLastRead+0.001);
  return offLastRead;
}
async function offStoreWarm(db,warm,snapshot){
  let newer;
  const stored=await db.update(OFF_FILES,warm.key,cur=>{
    const start=snapshot.row;
    // A POST may retire only the queued revision the editor actually saw.
    if(!snapshot.readOrder){
      if(cur?.queued&&(!start?.queued||cur.seq!==start.seq)) return;
      return warm;
    }
    // Only a later GET may replace a competing GET. Saves have no readOrder.
    const changed=cur?.ts!==start?.ts||cur?.text!==start?.text||cur?.mergeSeq!==start?.mergeSeq;
    if(cur?.queued||cur?.readOrder>=snapshot.readOrder||(changed&&!cur?.readOrder)){
      newer=cur;
      return;
    }
    warm.readOrder=snapshot.readOrder;
    if(cur?.mergeSeq!=null) warm.mergeSeq=cur.mergeSeq;
    return warm;
  });
  return {stored,newer};
}
