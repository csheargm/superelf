/* ══ PA_HELD_INK ══ PAHeldInk: ink written on a note copy shown before the node's read landed (PANote opts.onHeldInk).
   One IndexedDB record per stroke, keyed user|app|note|page|stroke id. Records are only added and deleted, never
   rewritten, so two tabs never overwrite each other's ink (coordinator 2026-12-12, R15: no round cap on data loss).
   They stay on this device until the app has merged them into a NODE copy of the note and says so (done).
   One tab drains at a time: navigator.locks 'pa-held-drain' (ifAvailable), held until done or HI_CLAIM_MS. */
const HI_DB='pa-held-ink', HI_DB_VERSION=1, HI_STORE='strokes', HI_IMPORTED='v1-';   // HI_IMPORTED: the id prefix of strokes imported from v5.63.7's file
const HI_CLAIM_MS=120000;   // a drain's longest hold: guessed, covers a slow node read and write per note; then another tab may drain
const hiUpgrade=(db)=>{ if(!db.objectStoreNames.contains(HI_STORE)) db.createObjectStore(HI_STORE,{keyPath:'key'}); };
// deps: db (offDb over HI_DB) or null; uid(); now(); lock(fn) → navigator.locks request ifAvailable, or null.
function makeHeldInk(d){
  const part=(v)=>typeof v==='string'&&v.length>0&&v.length<=200&&!v.includes('|');
  const pre=(slug)=>d.uid()+'|'+slug+'|';
  let claim=null;   // {token, release}: this tab's drain; a stale token (an old frame, an expired claim) changes nothing
  const later=d.setTimeout||((fn,ms)=>setTimeout(fn,ms)), cancel=d.clearTimeout||((t)=>clearTimeout(t));
  return {
    // recs: [{note,pid,sid,stroke}] → {ok} once COMMITTED; a record already there (the same stroke id) is left as it is.
    async put(slug,recs){ if(!d.db) return {ok:false,error:'no storage on this device'};
      if(!Array.isArray(recs)||!recs.every((r)=>r&&part(r.note)&&part(r.pid)&&part(r.sid)&&r.stroke&&typeof r.stroke==='object')) return {ok:false,error:'bad held ink'};
      for(const r of recs){ const key=pre(slug)+r.note+'|'+r.pid+'|'+r.sid;
        await d.db.putOnce(HI_STORE,{key,note:r.note,pid:r.pid,sid:r.sid,stroke:r.stroke,ts:d.now()}); }
      return {ok:true}; },
    // claim: this tab drains; answers rows and a token only when it holds the drain lock (busy:true when another tab
    // or another drain here does). The claim ends at done(token,release) or after HI_CLAIM_MS (the app stops earlier).
    async list(slug,want){ if(!d.db) return {ok:true,rows:[]};
      let token=null;
      if(want){ if(claim) return {ok:true,rows:[],busy:true};
        token=Math.random().toString(36).slice(2);
        const mine={token,release:null}; claim=mine;   // taken before any await: a second list in this tab is busy
        const got=d.lock?await new Promise((res)=>{ d.lock((l)=>{ if(!l){ res(false); return null; }
            return new Promise((done)=>{ const t=later(()=>{ if(mine.release) mine.release(); },HI_CLAIM_MS);
              mine.release=()=>{ mine.release=null; cancel(t); if(claim===mine) claim=null; done(); }; res(true); }); }).catch(()=>res(false)); }):true;
        if(!got){ if(claim===mine) claim=null; return {ok:true,rows:[],busy:true}; }
        if(!d.lock){ const t=later(()=>{ if(mine.release) mine.release(); },HI_CLAIM_MS);   // no Web Locks (an http origin): the same expiry
          mine.release=()=>{ mine.release=null; cancel(t); if(claim===mine) claim=null; }; } }
      let rows;
      try{ rows=await d.db.prefix(HI_STORE,pre(slug)); }
      catch(e){ if(token&&claim&&claim.token===token&&claim.release) claim.release(); throw e; }   // a failed list never keeps the lock
      return {ok:true,token,claimMs:HI_CLAIM_MS,rows:rows.filter((r)=>!r.gone).map((r)=>({note:r.note,pid:r.pid,sid:r.sid,stroke:r.stroke}))}; },
    // keys: [{note,pid,sid}] confirmed in a NODE copy of their note → deleted. release (with this drain's token) ends it.
    // An imported stroke (sid HI_IMPORTED…) leaves a tombstone instead: putOnce never stores that id again, so a later
    // import of the same old file cannot bring back a stroke the user has since moved or erased (GPT review r3).
    async done(slug,keys,rel,token){ try{ if(d.db&&Array.isArray(keys)) for(const k of keys) if(k&&part(k.note)&&part(k.pid)&&part(k.sid)){ const key=pre(slug)+k.note+'|'+k.pid+'|'+k.sid;
        if(k.sid.startsWith(HI_IMPORTED)) await d.db.put(HI_STORE,{key,gone:true}); else await d.db.del(HI_STORE,key); } }
      finally{ if(rel&&claim&&token&&claim.token===token&&claim.release) claim.release(); } return {ok:true}; },
  };
}
const PAHeldInk=(()=>{ let db=null; try{ db=window.indexedDB?offDb(window.indexedDB,HI_DB,HI_DB_VERSION,hiUpgrade):null; }catch(_){ db=null; /* storage blocked (private mode): put answers ok:false and the app says so */ }
  const locks=navigator.locks;
  return makeHeldInk({db,uid:()=>UID,now:()=>Date.now(),lock:locks?(fn)=>locks.request('pa-held-drain',{ifAvailable:true},fn):null}); })();
/* ══ PA_HELD_INK_END ══ */
