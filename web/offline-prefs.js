/* ══ PA_OFFLINE_PREFS_BEGIN ══ */
// PAOfflinePrefs — settings kept on this device while the node cannot be reached（离线时设置先存本机）.
// Owner iPhone 2026-12-16, network off: the app's ⚙ Settings said "Not saved: Load failed" and the shell's Settings
// opened empty and would not save. The account's settings live on the node (/api/profile). Now:
// - every good profile read is kept on the device (keep); a boot with no node opens on that copy (restore);
// - a Save with no node, or while the profile is only that copy, is kept as a PATCH of what it changed (queue for an
//   app, queueAccount for the shell sheet), never a snapshot that would put back another device's change;
// - when the node answers, flush() reads FRESH (an ok read only: never a refused one as a merge base), lays the
//   patches over it and writes PER PART; a part refused for its content (4xx but 409) is dropped setting by setting
//   and named; any other failure keeps the rest and tries again (next reach, next boot, a bounded timer online);
// - ONE writer (rounds 2 to 5): every profile read and write runs in one lane, one at a time, under one deadline; a
//   direct write that lands settles the queued parts it carried, goes into the device copy and into ME.
// This is NOT a sync engine: one small map per account in localStorage (PASW.remember), sent on the next reach.
// deps: remember/recall (PASW), uid(), fetchProfile(signal) → profile | {error,status} (throws when unreachable),
// putProfile(body,signal) → {ok} | {ok:false,error,status} (throws when unreachable), told(text) the line (R5),
// onFlushed(profile), later(fn,ms), install(profile) / merge(part) put a profile / a landed body in the shell's ME
// INSIDE the lane (round 4, G2), online() the shell's network state, busy() the shell sheet is open, taskMs (tests).
const OPF_PENDING_KEY='pa_prefs_pending';   // {uid: {slug: {set:{k:v}, del:[k], prompt?:string, gen}, '~account': {set, global?, gen}}}
const OPF_COPY_KEY='pa_prefs_copy';         // {uid: profile}: the last profile read from the node
const OPF_ACCT='~account';                  // the shell sheet's fields; '~' is never in an app slug (web.mjs slugOk)
// A failed try while online is tried again every 30 s, at most 6 times (then: the next reach, boot or Save). GUESSED: a
// node restart or a brief 5xx clears within a few minutes; more would hammer a broken node.
const OPF_RETRY_MS=30000, OPF_RETRY_MAX=6;
// ONE whole-call deadline on every lane task (round 5, B4; R19): a PUT stalled on a half-open connection held the lane.
// Past it the task's requests are aborted, the lane moves on, the Save is kept here and the slow line said while online.
// 15 s GUESSED, not measured on a slow link: under the apps' 20 s broker limit, so an app Save answers before it gives up.
const OPF_TASK_MS=15000;
// A read past its limit (== web/cache-first.js CF_TIMEOUT_CODE, test pinned): slow, not gone; never 'network' (round 6, R1).
const OPF_TIMEOUT='timeout', opfCause=(err)=>err&&err.code===OPF_TIMEOUT?OPF_TIMEOUT:'network';
const opfObj=(v)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const opfSame=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const opfClone=(v)=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
// A content refusal: the same patch would be refused again, so it is dropped (and said). 401/403/408/429, 5xx are not;
// nor 409, a conflict on the node: the next try reads fresh (round 2, F4).
const opfRefused=(st)=>Number.isInteger(st)&&st>=400&&st<500&&![401,403,408,409,429].includes(st);
const OPF_NOT_SAVED='设置未保存 · Settings not saved: ';
// A failure that is kept and tried again (5xx, 409, 429): not "not saved", which reads as lost (review round 4).
const OPF_NOT_YET='设置尚未保存，会自动重试 · Settings not saved yet, trying again: ';
// A profile read or write ran out of time while online: the node is slow, not gone; Saves wait here (G3, B4).
const OPF_SLOW='服务器响应慢，设置先存本机，稍后自动再读 · The server is slow; settings are kept on this device and read again by itself';
const OPF_ACCT_LABEL='账户设置 · account settings';
const OPF_NOT_READ='设置未读取 · Settings not read: ';   // a refused profile read (B5): the device copy stays in use
// The profile read and write over the shell's api() (one copy, R3: the shell and the tests use these).
async function opfFetchProfile(api,signal){ const r=await api('/api/profile',{signal}); let j=null;
  try{ j=await r.json(); }catch(_){ j=null; /* a text body: the status below says it */ }
  return (r.ok&&opfObj(j)&&!j.error)?j:{error:String((j&&j.error)||('HTTP '+r.status)),status:r.status}; }
async function opfPutProfile(api,body,signal){ const r=await api('/api/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal});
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
  const appsWas={};   // the value each changed prompt was opened with: queue() keeps only a change from it (rule a)
  for(const s of new Set([...Object.keys(wa),...Object.keys(na)])) if((wa[s]||'')!==(na[s]||'')){ apps[s]=String(na[s]||''); appsWas[s]=String(wa[s]||''); }
  return {fields,global,apps,appsWas};
}
// The node's checks of the sheet's account fields (web.mjs PUT /api/profile), in its own words: an offline Save the node
// would refuse is refused at once, sheet open (round 3, B2). The node stays the authority; this mirror is pinned to it
// by test/offline-prefs-writer.test.mjs, which sends one table of values to both (R3).
const OPF_FIELD_RULES=Object.freeze({
  briefingRetainDays:(v)=>{ const n=Number(v); return Number.isInteger(n)&&n>=1&&n<=3650?'':'briefingRetainDays must be an integer 1–3650 · 必须为1-3650的整数'; },
  briefingEmail:(v)=>{ const t=String(v).trim(); return !t||(t.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t))?'':'Invalid email address · 邮箱格式无效'; },
  postcode:(v)=>{ const t=String(v).trim(); return !t||/^[A-Za-z0-9][A-Za-z0-9 -]{2,11}$/.test(t)?'':'Invalid postcode · 邮编格式无效'; },
  country:(v)=>{ const t=String(v).trim(); return !t||/^[A-Za-z]{2}$/.test(t)?'':'Invalid country code · 国家代码无效 (e.g. US, CN, GB)'; },
});
// The first refusal the node would give these fields ('' = none). Like the node, a text field is checked only as a string.
function opfFieldError(fields){
  for(const [k,v] of Object.entries(opfObj(fields)?fields:{})){ const rule=OPF_FIELD_RULES[k];
    if(rule&&(k==='briefingRetainDays'||typeof v==='string')){ const e=rule(v); if(e) return e; } }
  return ''; }
// A landed write as the node keeps it (round 3, B1): never a password; a blank prompt is no override.
function opfNodeShape(body){ const b=opfClone(opfObj(body)?body:{}); delete b.password;
  const sp=b.systemPrompts; if(!opfObj(sp)) return b;
  if(typeof sp.global==='string'&&!sp.global.trim()) delete sp.global;
  if(opfObj(sp.apps)) for(const k of Object.keys(sp.apps)) if(!String(sp.apps[k]||'').trim()) delete sp.apps[k];
  return b; }
// The sheet's Save as sent (review round 5, B1): only the fields it changed (and the queued sheet fields it settles),
// laid over `cur`, the profile read inside the lane with the pending patches; never the form whole, whose blanks may
// mean "never read". systemPrompts is a whole map on the node, so it is `cur`'s with this Save's prompt changes.
function opfSheetBody(cur,diff,queued,password){ const out={}, sp=opfClone(opfObj(cur.systemPrompts)?cur.systemPrompts:{}), apps=opfObj(sp.apps)?sp.apps:{};
  for(const k of Object.keys(opfObj(queued)?queued:{})) out[k]=opfClone(cur[k]);
  Object.assign(out,opfClone(diff.fields)); if(password) out.password=password;
  if(typeof diff.global==='string'){ if(diff.global.trim()) sp.global=diff.global; else delete sp.global; }
  for(const [s,v] of Object.entries(diff.apps)){ if(v.trim()) apps[s]=v; else delete apps[s]; }
  sp.apps=apps; out.systemPrompts=sp; return out; }
// One pending part in pieces, one setting each (round 3, B2): only the setting the node refuses is dropped.
function opfPieces(x){ const out=[];
  for(const [k,v] of Object.entries(x.set||{})) out.push({set:{[k]:v}});
  for(const k of x.del||[]) out.push({set:{},del:[k]});
  for(const f of ['prompt','global']) if(typeof x[f]==='string') out.push({set:{},[f]:x[f]});
  return out; }
const opfEmptyPart=(b)=>!Object.keys(b.set||{}).length&&!(b.del||[]).length&&typeof b.prompt!=='string'&&typeof b.global!=='string';
function makeOfflinePrefs(d){
  let device=false;   // true while ME is this device's copy: a write then never goes out whole (see queue)
  const mapOf=(k)=>{ const a=d.recall(k); return opfObj(a)?a:{}; };
  const mine=(k)=>{ const u=d.uid(), a=mapOf(k); return u&&opfObj(a[u])?a[u]:null; };
  const setMine=(k,v)=>{ const u=d.uid(); if(!u) return; const a=mapOf(k); if(v==null) delete a[u]; else a[u]=v; d.remember(k,a); };
  const pending=()=>mine(OPF_PENDING_KEY)||{};
  const setPending=(p)=>setMine(OPF_PENDING_KEY,Object.keys(p).length?p:null);
  // Written and read back: PASW.remember swallows a full or private-mode store, and a Save must never say "kept" then.
  function savePending(p,slug){ setMine(OPF_PENDING_KEY,p); const back=pending()[slug]; return !!back&&back.gen===p[slug].gen; }
  function keep(me){ if(!opfObj(me)||me.error) return; setMine(OPF_COPY_KEY,opfClone(me)); }
  // A direct write that landed goes into the device copy too, or an offline relaunch opens on the value before it.
  function keepSent(body){ const c=mine(OPF_COPY_KEY); if(c) setMine(OPF_COPY_KEY,Object.assign(c,opfNodeShape(body))); }
  // One pending part laid over a profile `out` (changed in place): the sheet's fields and global prompt, or one app's
  // prefs and prompt override. Returns the body that writes just that part (appPrefs / systemPrompts are whole maps).
  function applyPart(out,slug,x){
    const sp=Object.assign({},opfObj(out.systemPrompts)?out.systemPrompts:{}), body={};
    if(slug===OPF_ACCT){ Object.assign(body,opfClone(x.set||{})); Object.assign(out,body);
      if(typeof x.global==='string'){ if(x.global.trim()) sp.global=x.global; else delete sp.global; out.systemPrompts=body.systemPrompts=sp; }
      return body; }
    const prefs=Object.assign({},opfObj(out.appPrefs)?out.appPrefs:{}), cur=Object.assign({},opfObj(prefs[slug])?prefs[slug]:{});
    for(const k of x.del||[]) delete cur[k];
    Object.assign(cur,opfClone(x.set||{})); prefs[slug]=cur; out.appPrefs=body.appPrefs=prefs;
    if(typeof x.prompt==='string'){ const apps=Object.assign({},opfObj(sp.apps)?sp.apps:{});
      if(x.prompt.trim()) apps[slug]=x.prompt.trim(); else delete apps[slug]; sp.apps=apps; out.systemPrompts=body.systemPrompts=sp; }
    return body;
  }
  // The pending patches laid over a profile (a copy is returned; the input is not changed).
  function overlay(me){
    const out=Object.assign({},opfObj(me)?me:{});
    for(const [slug,x] of Object.entries(pending())) applyPart(out,slug,x);
    return out;
  }
  function restore(){ device=true; const c=mine(OPF_COPY_KEY); return overlay(c?opfClone(c):{}); }
  // One app Save kept as a patch: the keys `next` changed from `was` (both this app's prefs), and the prompt override
  // when the sheet sent one (a string; '' clears it). Merged into what is pending for that app. → true when kept.
  // Rule a (review round 4, G1): the prompt is kept only when it differs from `promptWas`, the override the sheet opened
  // with ('' when none was read). A prefs-only switch echoes the override it read; queued, that echo wiped the node's
  // prompt (no copy on the device: '') or put an older one back over another device's newer one.
  function queue(slug,was,next,prompt,promptWas,into){
    const p=into||pending(), x=p[slug]||{set:{},del:[]}, w=opfObj(was)?was:{}, n=opfObj(next)?next:{};
    for(const k of Object.keys(n)) if(!Object.hasOwn(w,k)||!opfSame(w[k],n[k])){ x.set[k]=opfClone(n[k]); x.del=x.del.filter((y)=>y!==k); }
    for(const k of Object.keys(w)) if(!Object.hasOwn(n,k)){ delete x.set[k]; if(!x.del.includes(k)) x.del.push(k); }
    if(typeof prompt==='string'&&prompt.trim()!==String(promptWas||'').trim()) x.prompt=prompt;
    x.gen=(x.gen||0)+1; p[slug]=x; return into?true:rearm(savePending(p,slug));
  }
  // The shell sheet's Save kept as a patch: the fields it changed, and the global prompt ('' clears). → true when kept.
  function queueAccount(fields,global,into){
    const p=into||pending(), x=p[OPF_ACCT]||{set:{}};
    Object.assign(x.set,opfClone(opfObj(fields)?fields:{})); if(typeof global==='string') x.global=global;
    x.gen=(x.gen||0)+1; p[OPF_ACCT]=x; return into?true:rearm(savePending(p,OPF_ACCT));
  }
  function rearm(kept){ if(kept){ tries=0; if(d.online&&d.online()) again(OPF_RETRY_MS); } return kept; }   // a user Save: fresh tries (round 6; offline: the reach)
  // The shell sheet's whole Save (opfAccountDiff) → true when kept. All or nothing (nightly 2026-12-17): each part is laid `into` ONE map, written whole; a store that refuses it keeps the old map.
  function keepAccount(diff){ const p=pending(), parts=Object.keys(diff.apps);
    if(Object.keys(diff.fields).length||typeof diff.global==='string'){ queueAccount(diff.fields,diff.global,p); parts.push(OPF_ACCT); }
    for(const [slug,prompt] of Object.entries(diff.apps)) queue(slug,{},{},prompt,(diff.appsWas||{})[slug],p);
    return !parts.length||rearm(parts.every((s)=>savePending(p,s))); }
  // ONE lane for every profile READ and write (rounds 2, 3): an older value never lands after a newer one. `wrote` counts
  // the writes sent: a read is a merge base only when no write has gone through since.
  let lane=Promise.resolve(), wrote=0;
  // task(signal) under the deadline (B4): past it `signal` aborts its requests and the lane answers late() instead.
  function serial(task,late){ const out=lane.then(()=>bounded(task,late)); lane=out.then(()=>{},()=>{ /* reported by whoever awaited `out` */ }); return out; }
  function bounded(task,late){ const ac=new AbortController(); let t=null;
    const dead=new Promise((res)=>{ t=setTimeout(()=>{ res(late()); ac.abort(); },d.taskMs||OPF_TASK_MS); });
    return Promise.race([Promise.resolve().then(()=>task(ac.signal)),dead]).finally(()=>clearTimeout(t)); }
  function slow(){ if(d.online&&d.online()&&d.told){ d.told(OPF_SLOW); saidRetry=true; } again(OPF_RETRY_MS); }   // said online; else the pill
  const lateWrite=()=>{ slow(); return {ok:false,net:true,code:OPF_TIMEOUT,text:OPF_SLOW,error:OPF_SLOW}; };
  // A direct write (either sheet): `task(signal)` builds its body in the lane. {ok, sent?}: when ok, the queued parts it
  // carried are settled (parts {slug:'all'|'prompt'}; one queued anew meanwhile stays) and `sent` goes into the device
  // copy and ME. Round 5, B2: "device copy only" is re-checked HERE: a read ahead of it may have failed and installed the
  // copy, and a whole-map body built from it would revert every other app. → {device:true}: the caller keeps it here.
  function write(parts,task){ return serial(async(signal)=>{ if(device) return {ok:false,device:true,code:'device'};
    const was=opfClone(pending()), what=typeof parts==='function'?parts():parts;
    let r; try{ r=await task(signal); }finally{ wrote++; }
    if(signal.aborted) return r;   // past the deadline: the lane already answered lateWrite
    if(r&&r.ok){ settleParts(was,what); if(r.sent){ keepSent(r.sent); if(d.merge) d.merge(opfNodeShape(r.sent)); } } return r; },lateWrite); }   // rule b: ME follows every landed write
  // The shell sheet's Save (web/settings.js #pSave); put(body,signal) answers as relayJson. Node reachable: opfSheetBody
  // over a read in the lane. Else the diff is kept here once the node's own checks pass. → g, +offline:true when kept.
  async function sheetSave(base,body,put,notKept){ const diff=opfAccountDiff(base,body);
    const here=()=>{ const bad=opfFieldError(diff.fields); if(bad) return {ok:false,code:'refused',text:bad};
      return keepAccount(diff)?{ok:true,offline:true}:{ok:false,text:notKept}; };
    if(device) return here();
    const parts=()=>{ const o={[OPF_ACCT]:'all'}; for(const s of Object.keys(pending())) if(s!==OPF_ACCT) o[s]='prompt'; return o; };
    const g=await write(parts,async(signal)=>{ let me; try{ me=await d.fetchProfile(signal); }catch(err){ const code=opfCause(err); if(code===OPF_TIMEOUT&&!signal.aborted) slow(); return {ok:false,code}; }   // kept below; a timeout is the slow line, never Offline (R1)
      if(!opfObj(me)||me.error) return {ok:false,code:'refused',text:OPF_NOT_READ+String((me&&me.error)||'?')};
      keep(me); const cur=overlay(me); if(d.install) d.install(cur);
      const sent=opfSheetBody(cur,diff,(pending()[OPF_ACCT]||{}).set,body.password), r=await put(sent,signal);
      return r&&r.ok?Object.assign(r,{sent}):r; });
    return (!g.ok&&(g.device||g.code==='network'||g.code===OPF_TIMEOUT))?Object.assign(here(),{net:g.code}):g;
  }
  function settleParts(was,parts){ const now=pending();
    for(const [s,how] of Object.entries(parts)){ const a=was[s], b=now[s]; if(!a||!b) continue;
      if(how==='all'){ if(b.gen===a.gen) delete now[s]; continue; }
      if(typeof b.prompt==='string'&&b.prompt===a.prompt){ delete b.prompt; if(opfEmptyPart(b)) delete now[s]; } }
    setPending(now); }
  // What was sent (or refused for its content) leaves the queue, setting by setting: a value queued anew while it was
  // on the wire differs from the one sent, so it stays (and is sent next).
  function retire(slug,sent){ const now=pending(), b=now[slug]; if(!b) return;
    for(const [k,v] of Object.entries(sent.set||{})) if(b.set&&Object.hasOwn(b.set,k)&&opfSame(b.set[k],v)) delete b.set[k];
    if(b.del) b.del=b.del.filter((k)=>!(sent.del||[]).includes(k)||(b.set&&Object.hasOwn(b.set,k)));
    for(const f of ['prompt','global']) if(typeof sent[f]==='string'&&b[f]===sent[f]) delete b[f];
    if(opfEmptyPart(b)) delete now[slug]; setPending(now); }
  const labelOf=(slug)=>slug===OPF_ACCT?OPF_ACCT_LABEL:((d.label&&d.label(slug))||slug);
  // One part (or piece) laid over `node` and sent. → null (landed: `node` updated, retired) | {refused} | {net?, error}.
  async function send(node,slug,x,signal){
    const body=applyPart(opfClone(node),slug,x); let w;
    try{ w=await d.putProfile(body,signal); }catch(err){ return {net:true,error:String((err&&err.message)||err)}; }finally{ wrote++; }
    if(w&&w.ok){ Object.assign(node,body); retire(slug,x); return null; }
    const why=labelOf(slug)+': '+((w&&w.error)||'?');
    return opfRefused(w&&w.status)?{refused:why}:{error:OPF_NOT_YET+why};   // 5xx, 409, 429: kept, tried again
  }
  // A part the node refused: each setting alone; only the refused ones are dropped. → null | the failure that stopped it.
  async function sendPieces(node,slug,x,refused,signal){
    for(const piece of opfPieces(x)){ const q=await send(node,slug,piece,signal);
      if(q&&q.refused){ retire(slug,piece); refused.push(q.refused); continue; }
      if(q) return q; }
    return null; }
  let flushing=null, tries=0, timer=null, saidRetry=false;
  // → {ok:true, sent, left, profile} | {ok:true, sent:0} | {ok:false, error, say?, net?, retry?, dropped?, profile?}.
  // `profile`: the node's profile as written, what is still pending laid over. `fresh` {me, at}: the boot's read.
  function flush(fresh){ if(flushing) return flushing; const refused=[]; flushing=serial((signal)=>run(fresh,signal,refused),()=>lateFlush(refused)).then(after).finally(()=>{ flushing=null; }); return flushing; }
  const refusedLine=(refused)=>refused.length?OPF_NOT_SAVED+refused.join(' · '):'';
  // Past the deadline (round 6, R2): a part refused before the hang is already retired, so it is said here, named.
  function lateFlush(refused){ const said=refusedLine(refused); if(!said){ slow(); return {ok:false,net:true,error:OPF_SLOW}; }
    const say=d.online&&d.online()?said+' · '+OPF_SLOW:said; return {ok:false,net:true,error:say,say,retry:true,dropped:true}; }
  // A failed try while online is tried again; while the profile is only this device's copy, the whole read is (B5).
  function again(ms){ if(!d.later||timer||tries>=OPF_RETRY_MAX) return; tries++;
    timer=d.later(()=>{ timer=null;
      if(device){ if(d.busy&&d.busy()) return; /* the shell sheet is open: its close reads the profile (B1) */ load().then((me)=>{ if(!device&&d.onFlushed) d.onFlushed(me); }); }
      else if(Object.keys(pending()).length) flush().then((g)=>{ if(g.profile&&d.onFlushed) d.onFlushed(g.profile); }); },ms); }
  function clearSaid(){ if(saidRetry&&d.told){ saidRetry=false; d.told(''); } }
  function after(f){
    if(f.ok){ if(f.left) again(0); else { tries=0; clearSaid(); } return f; }   // left: a Save queued while this flush was on the wire
    // Said where the user looks (R5), whatever stopped the loop (B3): a refusal even when a later part met no network.
    if(f.say&&d.told){ d.told(f.say); saidRetry=!!f.retry; }
    if(f.retry||f.net) again(OPF_RETRY_MS);
    return f;
  }
  async function run(fresh,signal,refused){
    if(!Object.keys(pending()).length) return {ok:true,sent:0};
    let prof;
    try{ prof=(fresh&&fresh.at===wrote&&opfObj(fresh.me)&&!fresh.me.error)?fresh.me:await d.fetchProfile(signal); }
    catch(err){ if(opfCause(err)===OPF_TIMEOUT&&!signal.aborted) slow(); return {ok:false,net:true,code:opfCause(err),error:String((err&&err.message)||err)}; }   // the patches wait; slow: said (R1)
    if(!opfObj(prof)||prof.error){ const e='设置 · settings: '+String((prof&&prof.error)||'?'); return {ok:false,error:e,say:e,retry:true}; }   // never a merge base
    // Part by part (F4): the newest value of each part is read at its own send (a newer Save replaces an older one).
    const node=opfClone(prof); let sent=0, stop=null;
    for(const slug of Object.keys(pending())){
      const x=pending()[slug]; if(!x) continue;
      let r=await send(node,slug,x,signal);
      if(r&&r.refused){ if(opfPieces(x).length>1) r=await sendPieces(node,slug,x,refused,signal); else { retire(slug,x); refused.push(r.refused); r=null; } }
      if(r){ stop=r; break; }
      sent++;
    }
    if(signal.aborted) return {ok:false,net:true,dropped:refused.length?true:undefined};   // past the deadline: lateFlush said `refused`; nothing installed late
    device=false; keep(node); const profile=overlay(node);
    if(d.install) d.install(profile);   // rule b: in ME before the lane releases, so a write waiting behind this flush builds on it
    const said=refusedLine(refused), say=[said,stop&&!stop.net?stop.error:''].filter(Boolean).join(' · ');
    if(stop) return {ok:false,net:stop.net,error:stop.error,say,retry:true,dropped:refused.length?true:undefined,profile};
    if(refused.length) return {ok:false,dropped:true,error:said,say,profile};
    return {ok:true,sent,left:Object.keys(pending()).length>0,profile};
  }
  // The boot's read (in the lane, installed in ME there): the node's profile (kept, patches flushed) or, when the read
  // fails, this device's copy; a refused read (signed out, 5xx) is never installed as the profile (B5). Rule c (G3):
  // EVERY failed read schedules the bounded re-read; a refusal is said, and a thrown or late read while online too.
  async function load(){
    const copy=()=>{ const was=restore(); if(d.install) d.install(was); return {was}; };
    const got=await serial(async(signal)=>{ let me;
      try{ me=await d.fetchProfile(signal); }catch(err){ me=null; /* unreachable or too slow: the copy below, said when online */ }
      if(signal.aborted) return {};   // past the deadline: the lane answered copy() already
      if(!opfObj(me)||me.error){ if(me&&d.told){ d.told(OPF_NOT_READ+String(me.error||'?')); saidRetry=true; } else if(!me) slow(); return copy(); }
      device=false; tries=0; keep(me); clearSaid(); if(d.install) d.install(overlay(me));
      return {me,at:wrote}; },()=>{ slow(); return copy(); });
    if(got.was){ again(OPF_RETRY_MS); return got.was; }
    const me=got.me;
    if(Object.keys(pending()).length){ const f=await flush({me,at:got.at}); if(f.profile) return f.profile; }   // a refusal: flush said it
    return overlay(me);
  }
  return { load, keep, restore, overlay, queue, queueAccount, keepAccount, write, sheetSave, flush, pending, deviceOnly:()=>device, cause:opfCause };
}
const PAOfflinePrefs=makeOfflinePrefs({
  remember:PASW.remember, recall:PASW.recall, uid:()=>UID,
  fetchProfile:(s)=>opfFetchProfile(api,s), putProfile:(body,s)=>opfPutProfile(api,body,s),
  busy:()=>{ const c=document.getElementById('cfg'); return !!(c&&c.open); },   // the shell sheet is open (B1)
  told:(t)=>PAOffline.syncState({told:t}),   // the shell's state line: a settings line, never "tap to retry" (web/offline-client.js)
  label:(slug)=>{ const a=(PASW.recall(SW_APPS_KEY)||[]).find((x)=>x&&x.name===slug&&x.uid===UID); return a&&a.title; },   // the app's own title in the refusal line
  onFlushed:()=>sendAppPrefs(false),   // ME is already installed (install, in the lane)
  install:(p)=>{ ME=p; }, merge:(part)=>{ ME=Object.assign(ME||{},part); }, online:()=>!PAOffline.offline(),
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
  PAOfflinePrefs.flush().then((f)=>{ if(f.profile) sendAppPrefs(false); });   // ME installed in the lane (rule b); a refusal: flush said it
}
/* ══ PA_OFFLINE_PREFS_END ══ */
