/* ══ PA_ATTACH_COPY_BEGIN ══ */
// PAAttachCopy — this device's copy of the pictures an app re-displays（本机图片副本）: the broker kind 'attach-url'
// (a stationery picture, a photo on a note page). Owner iPhone 2026-12-16: with the network off a cached Journal note
// opened, but its stationery picture did not, because attach-url had no device copy at all (the warm set keeps note
// TEXT only, and web/sw.js leaves /api/* alone). Every picture fetched online is now kept here, so the next offline
// open of that note shows it; a picture this device never fetched answers code 'offline' (quiet: web/net-quiet.js).
// Store: Cache Storage `pa_attach` (not `pa-`: the worker deletes those per build), one text entry (the data: URL)
// per account and path. Cap: the node's `offline.attach_files` (lib/offline.mjs), remembered on the device at the
// config read (web/offline-client.js OFF_ATTACH_KEY); none known yet = no trimming, like the warm set.
// OFF_NEEDS_NODE and OFF_ATTACH_KEY come from web/offline-client.js, loaded first (R3: one definition each).
// deps: caches → window.caches or a fake or null; uid(); recall(key); offline() → PAOffline.offline(); fault(text).
// Driven by test/offline-attach.test.mjs on a fake Cache Storage.
const ATT_CACHE='pa_attach';
const ATT_URL='/__pa/attach/';   // never fetched: only the key of an entry
function makeAttachCopy(d){
  const key=(path)=>ATT_URL+encodeURIComponent(String(d.uid()||''))+'/'+String(path).split('/').map(encodeURIComponent).join('/');
  const why=(err)=>String((err&&err.message)||err||'unknown');
  async function get(path){
    if(!d.caches) return null;
    try{ const id=key(path), c=await d.caches.open(ATT_CACHE), r=await c.match(id); return r?await r.text():null; }
    catch(err){ d.fault('picture copy: '+why(err)); return null; }   // R5: the reason in PAOffline's status; the read answers as a miss
  }
  async function put(path,dataUrl){
    if(!d.caches||typeof dataUrl!=='string') return;
    try{ const id=key(path), c=await d.caches.open(ATT_CACHE);
      await c.put(id,new Response(dataUrl,{headers:{'content-type':'text/plain'}}));   // a re-put moves the entry to the end (newest)
      const cap=Number(d.recall(OFF_ATTACH_KEY)); if(!(Number.isInteger(cap)&&cap>0)) return;
      const ks=await c.keys(); for(const k of ks.slice(0,Math.max(0,ks.length-cap))) await c.delete(k); }
    catch(err){ d.fault('picture copy: '+why(err)); }   // a full device keeps no copy; the online answer is unaffected (R5: in status)
  }
  // fetchFn() → the shell's own attach-url answer {ok,dataUrl} or a coded failure.
  // A thumbnail, page and curl preview can request the same upload before
  // Cache Storage has it. Share only the in-flight immutable photo read.
  const pending=new Map();
  function read(path,fetchFn){
    // /api/upload gives each photo a timestamped path. Edits create a new upload.
    // Other attachments can change in place, so keep their online reads authoritative.
    const uid=d.uid(), offline=d.offline();
    const photo=uid&&/^uploads\/\d{13}_[\w.-]+\.(?:png|jpe?g|webp|gif|heic|avif)$/i.test(path);
    if(!photo||offline) return load(path,fetchFn,uid,offline,photo);
    const id=key(path);
    if(!pending.has(id)) pending.set(id,load(path,fetchFn,uid,offline,photo).finally(()=>pending.delete(id)));
    return pending.get(id);
  }
  async function load(path,fetchFn,uid,offline,photo){
    const changed=()=>d.uid()!==uid;
    const refused={ok:false,code:'unauthorized',error:'Account changed'};
    if(offline||photo){
      const u=await get(path);
      if(changed()) return refused;
      if(u) return {ok:true,dataUrl:u,local:true};
      if(offline) return {ok:false,code:'offline',error:OFF_NEEDS_NODE};
    }
    const r=await fetchFn();
    if(changed()) return refused;
    if(r&&r.ok) await put(path,r.dataUrl);
    else if(r&&(r.code==='network'||r.code==='timeout')){
      const u=await get(path);
      if(changed()) return refused;
      if(u) return {ok:true,dataUrl:u,local:true};
    }
    if(changed()) return refused;
    return r;
  }
  return { read, get, put };
}
const PAAttachCopy=makeAttachCopy({
  caches:(()=>{ try{ return window.caches||null; }catch(_){ return null; /* storage blocked: no copies, attach-url works as before */ } })(),
  uid:()=>UID, recall:PASW.recall, offline:()=>PAOffline.offline(),
  fault:(t)=>{ PAOffline.syncState({error:t}); },
});
/* ══ PA_ATTACH_COPY_END ══ */
