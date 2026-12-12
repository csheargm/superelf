/* ══ PA_HELD_INK ══ PAHeldInk: ink written on a note copy shown before the node's read landed (PANote opts.onHeldInk).
   One IndexedDB record per stroke, keyed user|app|note|page|stroke id. Records are only added and deleted, never
   rewritten, so two tabs never overwrite each other's ink (coordinator 2026-12-12, R15: no round cap on data loss).
   They stay on this device until the app has merged them into a NODE copy of the note and says so (done).
   One tab drains at a time: navigator.locks 'pa-held-drain' (ifAvailable), held until done or HI_CLAIM_MS. */
const HI_DB='pa-held-ink', HI_DB_VERSION=1, HI_STORE='strokes';
const HI_CLAIM_MS=120000;   // a drain's longest hold: guessed, covers a slow node read and write per note; then another tab may drain
const hiUpgrade=(db)=>{ if(!db.objectStoreNames.contains(HI_STORE)) db.createObjectStore(HI_STORE,{keyPath:'key'}); };
// deps: db (offDb over HI_DB) or null; uid(); now(); lock(fn) → navigator.locks request ifAvailable, or null.
function makeHeldInk(d){
  const part=(v)=>typeof v==='string'&&v.length>0&&v.length<=200&&!v.includes('|');
  const pre=(slug)=>d.uid()+'|'+slug+'|';
  let release=null;
  return {
    // recs: [{note,pid,sid,stroke}] → {ok}; a record already there (the same stroke id) is left as it is.
    async put(slug,recs){ if(!d.db) return {ok:false,error:'no storage on this device'};
      if(!Array.isArray(recs)||!recs.every((r)=>r&&part(r.note)&&part(r.pid)&&part(r.sid)&&r.stroke&&typeof r.stroke==='object')) return {ok:false,error:'bad held ink'};
      for(const r of recs){ const key=pre(slug)+r.note+'|'+r.pid+'|'+r.sid;
        await d.db.update(HI_STORE,key,(prev)=>prev?undefined:{key,note:r.note,pid:r.pid,sid:r.sid,stroke:r.stroke,ts:d.now()}); }
      return {ok:true}; },
    // claim: this tab drains; answers rows only when it holds the drain lock (busy:true when another tab does).
    async list(slug,claim){ if(!d.db) return {ok:true,rows:[]};
      if(claim&&d.lock&&!release){ const got=await new Promise((res)=>{ d.lock((l)=>{ if(!l){ res(false); return null; }
          return new Promise((done)=>{ const t=setTimeout(()=>{ if(release) release(); },HI_CLAIM_MS); release=()=>{ release=null; clearTimeout(t); done(); }; res(true); }); }).catch(()=>res(false)); });
        if(!got) return {ok:true,rows:[],busy:true}; }
      const rows=await d.db.prefix(HI_STORE,pre(slug));
      return {ok:true,rows:rows.map((r)=>({note:r.note,pid:r.pid,sid:r.sid,stroke:r.stroke}))}; },
    // keys: [{note,pid,sid}] now in a node copy of their note → deleted; release ends this tab's drain.
    async done(slug,keys,rel){ try{ if(d.db&&Array.isArray(keys)) for(const k of keys) if(k&&part(k.note)&&part(k.pid)&&part(k.sid)) await d.db.del(HI_STORE,pre(slug)+k.note+'|'+k.pid+'|'+k.sid); }
      finally{ if(rel&&release) release(); } return {ok:true}; },
  };
}
const PAHeldInk=(()=>{ let db=null; try{ db=window.indexedDB?offDb(window.indexedDB,HI_DB,HI_DB_VERSION,hiUpgrade):null; }catch(_){ db=null; /* storage blocked (private mode): put answers ok:false and the app says so */ }
  const locks=navigator.locks;
  return makeHeldInk({db,uid:()=>UID,now:()=>Date.now(),lock:locks?(fn)=>locks.request('pa-held-drain',{ifAvailable:true},fn):null}); })();
/* ══ PA_HELD_INK_END ══ */
