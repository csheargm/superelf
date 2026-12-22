/* ══ PA_OFFLINE_BEGIN ══ */
const offReq=(r)=>new Promise((resolve,reject)=>{ r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error||new Error('IndexedDB request failed')); });
// The database, opened once (again after a failed open): get/put/add/del/all/count over its stores.
// name/version/upgrade default to this queue's; web/local-save.js opens its own database through it (R3).
const offUpgrade=(db)=>{
  if(!db.objectStoreNames.contains(OFF_WRITES)) db.createObjectStore(OFF_WRITES,{keyPath:'seq',autoIncrement:true});
  if(!db.objectStoreNames.contains(OFF_FILES)) db.createObjectStore(OFF_FILES,{keyPath:'key'}); };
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
    enqueue:async(row,key,seen,busy)=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction([OFF_WRITES,OFF_FILES],'readwrite');
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error||new Error('Offline save aborted'));
        const files=tx.objectStore(OFF_FILES), prev=files.get(key);
        prev.onsuccess=()=>{
          try{
            const prior=prev.result;
            const draft=offQueueDraft(row,prior,seen);
            const added=tx.objectStore(OFF_WRITES).add({...draft,kind:'save-data'});
            added.onsuccess=()=>files.put({...draft,key,seq:added.result,queued:true,
              needsMerge:!!(busy||offNeedsMerge(prior,seen)),base:offBaseOf(prior,seen)});
          }catch(err){ reject(err); tx.abort(); }
        };
      });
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

// A drain owns one file across the read, POST and cleanup. A foreground
// edit during the drain goes straight to the durable queue instead of
// racing the POST. Normal writes need no lock on unrelated paths.
const offWriters=new Map();
async function offWithWriter(key,mode,run,busy){
  const locks=globalThis.navigator?.locks;
  if(locks) return locks.request('pa-offline/'+key,{mode,ifAvailable:true},lock=>lock?run():busy());
  // Older browsers and plain HTTP: coordinate this tab only.
  const n=offWriters.get(key)||0;
  if(n<0||(n&&mode==='exclusive')) return busy();
  offWriters.set(key,mode==='exclusive'?-1:n+1);
  try{ return await run(); }
  finally{
    const count=offWriters.get(key);
    if(count>1) offWriters.set(key,count-1);
    else offWriters.delete(key);
  }
}

// Consolidate concurrent edits before appending a replacement queue row.
// The editor's snapshot is the common ancestor of the two local drafts.
// The queued base remains the last server version until the POST commits.
function offQueueDraft(row,prior,seen){
  if(!prior?.queued||row.path.endsWith('.md')||prior.text===seen||prior.text===row.text) return row;
  const text=mergeOffline(row.text,prior.text,seen??null).text;
  return {...row,text,bytes:offBytes(text)};
}

// A read may update only the mirror revision present when the GET started.
// Compare the content too because several writes can share a clock tick.
async function offStoreWarm(db,warm,fromRead){
  let newer;
  const stored=await db.update(OFF_FILES,warm.key,cur=>{
    if(!fromRead) return warm;
    const start=fromRead.row;
    if(cur?.queued||cur?.ts!==start?.ts||cur?.text!==start?.text||cur?.mergeSeq!==start?.mergeSeq){
      newer=cur;
      return;
    }
    return cur?.mergeSeq!=null?{...warm,mergeSeq:cur.mergeSeq}:warm;
  });
  return {stored,newer};
}
