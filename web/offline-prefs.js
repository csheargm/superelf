/* ══ PA_OFFLINE_PREFS_BEGIN ══ */
// PAOfflinePrefs — app settings kept on this device while the node cannot be reached（离线时设置先存本机）.
// Owner iPhone 2026-12-16, network off: the app's ⚙ Settings said "未保存 · Not saved: Load failed" and would not
// close. An app's settings live on the account (profile.appPrefs[slug], profile.systemPrompts.apps[slug]); the shell
// reads them once at boot (web/settings.js loadProfile), and offline that read failed, so the sheet opened on empty
// settings and every Save failed.
// Now:
// - every profile read that succeeds keeps a copy of those two fields on this device (keep), and a boot that cannot
//   reach the node opens on that copy (restore), so the sheet shows the right settings offline;
// - a Save that cannot reach the node (or any Save while the profile is only this device's copy) is kept here as a
//   PER-KEY PATCH (queue): only the keys that Save changed, never the whole object. Sending a snapshot would put back
//   every other app's settings as this device last saw them, and wipe what another device changed meanwhile;
// - when the node answers again, flush() reads the profile FRESH, lays the patches over it and writes it once
//   (the same read-then-merge rule as web/app-prefs.inline.html). A refused write keeps the patches for the next try.
// This is NOT a sync engine: one small map per account in localStorage (PASW.remember), sent on the next reach.
// deps: remember/recall (PASW), uid(), fetchProfile() → the profile JSON, throws when the node cannot be reached;
// putProfile(body) → {ok, error}, throws when the node cannot be reached. Driven by test/offline-prefs.test.mjs.
const OPF_PENDING_KEY='pa_prefs_pending';   // {uid: {slug: {set:{k:v}, del:[k], prompt?:string, gen}}}
const OPF_COPY_KEY='pa_prefs_copy';         // {uid: {appPrefs, systemPrompts}}: the last profile read from the node
const opfObj=(v)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const opfSame=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const opfClone=(v)=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
function makeOfflinePrefs(d){
  let device=false;   // true while ME is this device's copy: a write then never goes out whole (see queue)
  const mapOf=(k)=>{ const a=d.recall(k); return opfObj(a)?a:{}; };
  const mine=(k)=>{ const u=d.uid(), a=mapOf(k); return u&&opfObj(a[u])?a[u]:null; };
  const setMine=(k,v)=>{ const u=d.uid(); if(!u) return; const a=mapOf(k); if(v==null) delete a[u]; else a[u]=v; d.remember(k,a); };
  const pending=()=>mine(OPF_PENDING_KEY)||{};
  function keep(me){ if(!opfObj(me)) return; setMine(OPF_COPY_KEY,{appPrefs:opfObj(me.appPrefs)?me.appPrefs:{},systemPrompts:opfObj(me.systemPrompts)?me.systemPrompts:{}}); }
  // The pending patches laid over a profile (a copy is returned; the input is not changed).
  function overlay(me){
    const out=Object.assign({},opfObj(me)?me:{}), p=pending(); if(!Object.keys(p).length) return out;
    const prefs=Object.assign({},opfObj(out.appPrefs)?out.appPrefs:{});
    const sp=Object.assign({},opfObj(out.systemPrompts)?out.systemPrompts:{}), apps=Object.assign({},opfObj(sp.apps)?sp.apps:{});
    for(const [slug,x] of Object.entries(p)){
      const cur=Object.assign({},opfObj(prefs[slug])?prefs[slug]:{});
      for(const k of x.del||[]) delete cur[k];
      Object.assign(cur,opfClone(x.set||{})); prefs[slug]=cur;
      if(typeof x.prompt==='string'){ if(x.prompt.trim()) apps[slug]=x.prompt.trim(); else delete apps[slug]; }
    }
    sp.apps=apps; out.appPrefs=prefs; out.systemPrompts=sp; return out;
  }
  function restore(){ device=true; const c=mine(OPF_COPY_KEY); return overlay(c?opfClone(c):{}); }
  // One Save kept as a patch: the keys `next` changed from `was` (both this app's prefs), and the prompt override when
  // the sheet sent one (a string; '' clears it). Merged into what is already pending for that app.
  function queue(slug,was,next,prompt){
    const p=pending(), x=p[slug]||{set:{},del:[]}, w=opfObj(was)?was:{}, n=opfObj(next)?next:{};
    for(const k of Object.keys(n)) if(!Object.hasOwn(w,k)||!opfSame(w[k],n[k])){ x.set[k]=opfClone(n[k]); x.del=x.del.filter((y)=>y!==k); }
    for(const k of Object.keys(w)) if(!Object.hasOwn(n,k)){ delete x.set[k]; if(!x.del.includes(k)) x.del.push(k); }
    if(typeof prompt==='string') x.prompt=prompt;
    x.gen=(x.gen||0)+1; p[slug]=x; setMine(OPF_PENDING_KEY,p);
  }
  let flushing=null;
  // → {ok:true, profile} (the node's profile with the patches written) | {ok:true, sent:0} | {ok:false, error, net}.
  // `fresh`: a profile the caller has just read from the node (boot), so it is not read twice.
  function flush(fresh){ return flushing||(flushing=run(fresh).finally(()=>{ flushing=null; })); }
  async function run(fresh){
    const sent=pending(), slugs=Object.keys(sent);
    if(!slugs.length) return {ok:true,sent:0};
    let prof;
    try{ prof=opfObj(fresh)?fresh:await d.fetchProfile(); }
    catch(err){ return {ok:false,net:true,error:String((err&&err.message)||err)}; }   // still unreachable: the patches wait for the next reach
    const merged=overlay(prof);
    const body={appPrefs:merged.appPrefs,systemPrompts:merged.systemPrompts};
    let w; try{ w=await d.putProfile(body); }catch(err){ return {ok:false,net:true,error:String((err&&err.message)||err)}; }
    if(!(w&&w.ok)) return {ok:false,error:(w&&w.error)||'?'};   // a refusal: kept, retried at the next reach; the caller shows it (R5)
    // Only the patches this write carried are retired: one queued while it was on the wire (a higher gen) stays.
    const now=pending(); for(const s of slugs) if(now[s]&&now[s].gen===sent[s].gen) delete now[s];
    setMine(OPF_PENDING_KEY,Object.keys(now).length?now:null);
    device=false; const out=Object.assign({},prof,body); keep(out);
    return {ok:true,sent:slugs.length,profile:out};
  }
  // The boot's read: the node's profile (kept, pending patches flushed) or, when the node cannot be reached, this
  // device's copy. A refusal (signed out, 5xx) is the node's answer as before: fetchProfile returns it, nothing kept.
  async function load(){
    let me; try{ me=await d.fetchProfile(); }catch(err){ return restore(); }   // unreachable: the copy (R5: the Offline pill says so)
    device=false; if(!opfObj(me)||me.error) return me;
    keep(me);
    if(Object.keys(pending()).length){ const f=await flush(me); if(f.ok&&f.profile) return f.profile; }
    return overlay(me);
  }
  return { load, keep, restore, overlay, queue, flush, pending, deviceOnly:()=>device };
}
const PAOfflinePrefs=makeOfflinePrefs({
  remember:PASW.remember, recall:PASW.recall, uid:()=>UID,
  fetchProfile:async()=>(await api('/api/profile')).json(),
  putProfile:async(body)=>{ const r=await api('/api/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(r.ok) return {ok:true}; let why=''; try{ why=(await r.json()).error||''; }catch(_){ why=''; /* a text body: the status says it */ } return {ok:false,error:why||('HTTP '+r.status)}; },
});
// The shell's network state changed (web/offline-client.js onNetChange): the app frame hears it (web/net-quiet.js),
// and on the way back the settings kept on this device go to the node, then the frame gets the merged prefs.
function paNetChanged(off){
  const fw=document.getElementById('fr'); const w=fw&&fw.contentWindow;
  if(w&&fw.src!=='about:blank') try{ w.postMessage({pa:'net',offline:off},'*'); }catch(_){ /* a frame mid-navigation: the next prefs push carries the state */ }
  if(off) return;
  // The profile was only this device's copy: read it whole now (loadProfile flushes the patches on the way), unless the
  // shell's own Settings is open on it (a reload would overwrite what is being typed; its Save reads the profile again).
  if(PAOfflinePrefs.deviceOnly()){ const cfg=document.getElementById('cfg'); if(!(cfg&&cfg.open)) loadProfile().then(()=>sendAppPrefs(false)); return; }
  if(!Object.keys(PAOfflinePrefs.pending()).length) return;
  PAOfflinePrefs.flush().then((f)=>{ if(f.ok&&f.profile){ ME=Object.assign(ME||{},f.profile); sendAppPrefs(false); }
    else if(!f.ok&&!f.net) PAOffline.syncState({fail:'设置 · settings: '+f.error}); });   // a refusal: the line says it, tap retries the drain (R5)
}
/* ══ PA_OFFLINE_PREFS_END ══ */
