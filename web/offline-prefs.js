/* ══ PA_OFFLINE_PREFS_BEGIN ══ */
// PAOfflinePrefs — settings kept on this device while the node cannot be reached（离线时设置先存本机）.
// Owner iPhone 2026-12-16, network off: the app's ⚙ Settings said "未保存 · Not saved: Load failed" and would not
// close, and the shell's own Settings opened empty and refused to save. The account's settings live on the node
// (/api/profile); the shell reads them at boot (web/settings.js loadProfile).
// Now:
// - every profile read that succeeds keeps a copy of the profile on this device (keep), and a boot that cannot reach
//   the node opens on that copy (restore), so both Settings sheets show the right values offline;
// - a Save that cannot reach the node (or any Save while the profile is only this device's copy) is kept here as a
//   PATCH (queue for an app's prefs and prompt, queueAccount for the shell sheet's fields): only what that Save changed,
//   never the whole object. Sending a snapshot would put back what another device changed meanwhile;
// - when the node answers again, flush() reads the profile FRESH (an ok, error-free read only: a refused read is never
//   a merge base, or the whole-replace appPrefs write would erase every other app), lays the patches over it and writes
//   it once. A write the node refuses for its content (4xx) drops those patches and says so; any other failure keeps
//   them and tries again (the next reach, the next boot, or a bounded timer while online).
// This is NOT a sync engine: one small map per account in localStorage (PASW.remember), sent on the next reach.
// deps: remember/recall (PASW), uid(), fetchProfile() → profile | {error,status} (throws when unreachable),
// putProfile(body) → {ok} | {ok:false,error,status} (throws when unreachable), told(text) the refusal line (R5),
// onFlushed(profile) a flush the caller did not await, later(fn,ms). Driven by test/offline-prefs.test.mjs.
const OPF_PENDING_KEY='pa_prefs_pending';   // {uid: {slug: {set:{k:v}, del:[k], prompt?:string, gen}, '~account': {set, global?, gen}}}
const OPF_COPY_KEY='pa_prefs_copy';         // {uid: profile}: the last profile read from the node
const OPF_ACCT='~account';                  // the shell sheet's fields; '~' is never in an app slug (web.mjs slugOk)
// A failed flush while online is tried again this often, at most this many times (then: the next reach or boot).
// 30 s x 6 GUESSED: a node restart or a brief 5xx clears within a few minutes; more would hammer a broken node.
const OPF_RETRY_MS=30000, OPF_RETRY_MAX=6;
const opfObj=(v)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const opfSame=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const opfClone=(v)=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
// A content refusal: the same patch would be refused again, so it is dropped (and said). 401/403/408/429 and 5xx are not.
const opfRefused=(st)=>Number.isInteger(st)&&st>=400&&st<500&&![401,403,408,429].includes(st);
// The profile read and write over the shell's api() (one copy, R3: the shell and the tests use these).
async function opfFetchProfile(api){ const r=await api('/api/profile'); let j=null;
  try{ j=await r.json(); }catch(_){ j=null; /* a text body: the status below says it */ }
  return (r.ok&&opfObj(j)&&!j.error)?j:{error:String((j&&j.error)||('HTTP '+r.status)),status:r.status}; }
async function opfPutProfile(api,body){ const r=await api('/api/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  if(r.ok) return {ok:true}; let why=''; try{ why=(await r.json()).error||''; }catch(_){ why=''; /* a text body: the status says it */ }
  return {ok:false,error:why||('HTTP '+r.status),status:r.status}; }
// What the shell sheet's Save changed against the values it opened with (web/settings.js): the plain fields, the global
// prompt and each app's prompt ('' clears). A password is never kept on a device: it goes to the node or nowhere.
function opfAccountDiff(base,body){
  const b=opfObj(base)?base:{}, n=opfObj(body)?body:{}, fields={}, apps={};
  for(const k of Object.keys(n)) if(k!=='systemPrompts'&&k!=='password'&&!opfSame(n[k],b[k])) fields[k]=opfClone(n[k]);
  const was=opfObj(b.systemPrompts)?b.systemPrompts:{}, now=opfObj(n.systemPrompts)?n.systemPrompts:{};
  const global=(now.global||'')!==(was.global||'')?String(now.global||''):undefined;
  const wa=opfObj(was.apps)?was.apps:{}, na=opfObj(now.apps)?now.apps:{};
  for(const s of new Set([...Object.keys(wa),...Object.keys(na)])) if((wa[s]||'')!==(na[s]||'')) apps[s]=String(na[s]||'');
  return {fields,global,apps};
}
function makeOfflinePrefs(d){
  let device=false;   // true while ME is this device's copy: a write then never goes out whole (see queue)
  const mapOf=(k)=>{ const a=d.recall(k); return opfObj(a)?a:{}; };
  const mine=(k)=>{ const u=d.uid(), a=mapOf(k); return u&&opfObj(a[u])?a[u]:null; };
  const setMine=(k,v)=>{ const u=d.uid(); if(!u) return; const a=mapOf(k); if(v==null) delete a[u]; else a[u]=v; d.remember(k,a); };
  const pending=()=>mine(OPF_PENDING_KEY)||{};
  // Written and read back: PASW.remember swallows a full or private-mode store, and a Save must never say "kept" then.
  function savePending(p,slug){ setMine(OPF_PENDING_KEY,p); const back=pending()[slug]; return !!back&&back.gen===p[slug].gen; }
  function keep(me){ if(!opfObj(me)||me.error) return; setMine(OPF_COPY_KEY,opfClone(me)); }
  // The pending patches laid over a profile (a copy is returned; the input is not changed).
  function overlay(me){
    const out=Object.assign({},opfObj(me)?me:{}), p=pending(); if(!Object.keys(p).length) return out;
    const prefs=Object.assign({},opfObj(out.appPrefs)?out.appPrefs:{});
    const sp=Object.assign({},opfObj(out.systemPrompts)?out.systemPrompts:{}), apps=Object.assign({},opfObj(sp.apps)?sp.apps:{});
    for(const [slug,x] of Object.entries(p)){
      if(slug===OPF_ACCT){ Object.assign(out,opfClone(x.set||{}));
        if(typeof x.global==='string'){ if(x.global.trim()) sp.global=x.global; else delete sp.global; } continue; }
      const cur=Object.assign({},opfObj(prefs[slug])?prefs[slug]:{});
      for(const k of x.del||[]) delete cur[k];
      Object.assign(cur,opfClone(x.set||{})); prefs[slug]=cur;
      if(typeof x.prompt==='string'){ if(x.prompt.trim()) apps[slug]=x.prompt.trim(); else delete apps[slug]; }
    }
    sp.apps=apps; out.appPrefs=prefs; out.systemPrompts=sp; return out;
  }
  function restore(){ device=true; const c=mine(OPF_COPY_KEY); return overlay(c?opfClone(c):{}); }
  // One app Save kept as a patch: the keys `next` changed from `was` (both this app's prefs), and the prompt override
  // when the sheet sent one (a string; '' clears it). Merged into what is pending for that app. → true when kept.
  function queue(slug,was,next,prompt){
    const p=pending(), x=p[slug]||{set:{},del:[]}, w=opfObj(was)?was:{}, n=opfObj(next)?next:{};
    for(const k of Object.keys(n)) if(!Object.hasOwn(w,k)||!opfSame(w[k],n[k])){ x.set[k]=opfClone(n[k]); x.del=x.del.filter((y)=>y!==k); }
    for(const k of Object.keys(w)) if(!Object.hasOwn(n,k)){ delete x.set[k]; if(!x.del.includes(k)) x.del.push(k); }
    if(typeof prompt==='string') x.prompt=prompt;
    x.gen=(x.gen||0)+1; p[slug]=x; return savePending(p,slug);
  }
  // The shell sheet's Save kept as a patch: `fields` holds only the fields it changed (name, about…), `global` the
  // global prompt when it changed (a string; '' clears it). → true when kept.
  function queueAccount(fields,global){
    const p=pending(), x=p[OPF_ACCT]||{set:{}};
    Object.assign(x.set,opfClone(opfObj(fields)?fields:{})); if(typeof global==='string') x.global=global;
    x.gen=(x.gen||0)+1; p[OPF_ACCT]=x; return savePending(p,OPF_ACCT);
  }
  // The shell sheet's whole Save (opfAccountDiff) kept here. → true when every part was kept.
  function keepAccount(diff){ let ok=true;
    if(Object.keys(diff.fields).length||typeof diff.global==='string') ok=queueAccount(diff.fields,diff.global);
    for(const [slug,prompt] of Object.entries(diff.apps)) ok=queue(slug,{},{},prompt)&&ok;
    return ok; }
  // A direct write of the whole maps succeeded and carried this app's pending patch (ME holds it): it is retired, so a
  // later flush cannot write the older value over the newer one. `gen` is the patch's gen read before that write.
  const genOf=(slug)=>{ const x=pending()[slug]; return x?x.gen:0; };
  function settle(slug,gen){ const p=pending(); if(!p[slug]||p[slug].gen!==gen) return; delete p[slug]; setMine(OPF_PENDING_KEY,Object.keys(p).length?p:null); }
  // Retire the patches one write carried (a patch queued while it was on the wire has a higher gen and stays).
  function retire(sent){ const now=pending(); for(const s of Object.keys(sent)) if(now[s]&&now[s].gen===sent[s].gen) delete now[s];
    setMine(OPF_PENDING_KEY,Object.keys(now).length?now:null); }
  let flushing=null, tries=0, timer=null;
  // → {ok:true, profile} (the node's profile, patches written, what is still pending laid over) | {ok:true, sent:0} |
  // {ok:false, error, net?, dropped?}. `fresh`: a profile the caller has just read from the node (boot), not read twice.
  function flush(fresh){ return flushing||(flushing=run(fresh).then(after).finally(()=>{ flushing=null; })); }
  function after(f){
    if(f.ok){ tries=0; return f; }
    if(!f.net&&d.told) d.told(f.error);   // a refusal is said where the user looks (R5); a network failure: the Offline pill
    if(!f.dropped&&d.later&&!timer&&tries<OPF_RETRY_MAX){ tries++;
      timer=d.later(()=>{ timer=null; if(Object.keys(pending()).length) flush().then((g)=>{ if(g.ok&&g.profile&&d.onFlushed) d.onFlushed(g.profile); }); },OPF_RETRY_MS); }
    return f;
  }
  async function run(fresh){
    const sent=pending(), slugs=Object.keys(sent);
    if(!slugs.length) return {ok:true,sent:0};
    let prof;
    try{ prof=opfObj(fresh)&&!fresh.error?fresh:await d.fetchProfile(); }
    catch(err){ return {ok:false,net:true,error:String((err&&err.message)||err)}; }   // still unreachable: the patches wait
    if(!opfObj(prof)||prof.error) return {ok:false,error:'设置 · settings: '+String((prof&&prof.error)||'?')};   // never a merge base
    const merged=overlay(prof), acct=sent[OPF_ACCT];
    const body=Object.assign({},acct?opfClone(acct.set||{}):{},{appPrefs:merged.appPrefs,systemPrompts:merged.systemPrompts});
    let w; try{ w=await d.putProfile(body); }catch(err){ return {ok:false,net:true,error:String((err&&err.message)||err)}; }
    if(!(w&&w.ok)){ const dropped=opfRefused(w&&w.status); if(dropped) retire(sent);
      return {ok:false,dropped,error:'设置未保存 · Settings not saved: '+((w&&w.error)||'?')}; }
    retire(sent);
    device=false; const node=Object.assign({},prof,body); keep(node);
    return {ok:true,sent:slugs.length,profile:overlay(node)};
  }
  // The boot's read: the node's profile (kept, pending patches flushed) or, when the node cannot be reached, this
  // device's copy. A refusal (signed out, 5xx) is the node's answer as before: returned, nothing kept.
  async function load(){
    let me; try{ me=await d.fetchProfile(); }catch(err){ return restore(); }   // unreachable: the copy (R5: the Offline pill says so)
    device=false; if(!opfObj(me)||me.error) return me;
    keep(me);
    if(Object.keys(pending()).length){ const f=await flush(me); if(f.ok&&f.profile) return f.profile; }   // a refusal: flush said it
    return overlay(me);
  }
  return { load, keep, restore, overlay, queue, queueAccount, keepAccount, genOf, settle, flush, pending, deviceOnly:()=>device };
}
const PAOfflinePrefs=makeOfflinePrefs({
  remember:PASW.remember, recall:PASW.recall, uid:()=>UID,
  fetchProfile:()=>opfFetchProfile(api), putProfile:(body)=>opfPutProfile(api,body),
  told:(t)=>PAOffline.syncState({fail:t}),   // the shell's state line: red, tap shows it again (web/offline-client.js)
  onFlushed:(p)=>{ ME=Object.assign(ME||{},p); sendAppPrefs(false); },
  later:(fn,ms)=>setTimeout(fn,ms),
});
// The shell's network state changed (web/offline-client.js onNetChange): the app frame hears it (web/net-quiet.js),
// and on the way back the settings kept on this device go to the node, then the frame gets the merged prefs.
function paNetChanged(off){
  const fw=document.getElementById('fr'); const w=fw&&fw.contentWindow;
  if(w&&fw.src!=='about:blank') try{ w.postMessage({pa:'net',offline:off},'*'); }catch(_){ /* a frame mid-navigation: the next prefs push carries the state */ }
  if(off) return;
  // The profile was only this device's copy: read it whole now (loadProfile flushes the patches on the way), unless the
  // shell's own Settings is open on it: a reload would overwrite what is being typed. Its Save stays a per-field patch
  // while deviceOnly() (web/settings.js), and closing the sheet reads the profile then.
  if(PAOfflinePrefs.deviceOnly()){ const cfg=document.getElementById('cfg'); if(!(cfg&&cfg.open)) loadProfile().then(()=>sendAppPrefs(false)); return; }
  if(!Object.keys(PAOfflinePrefs.pending()).length) return;
  PAOfflinePrefs.flush().then((f)=>{ if(f.ok&&f.profile){ ME=Object.assign(ME||{},f.profile); sendAppPrefs(false); } });   // a refusal: flush said it
}
/* ══ PA_OFFLINE_PREFS_END ══ */
