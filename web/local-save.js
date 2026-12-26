/* ══ PA_LOCAL_SAVE_BEGIN ══ */
// PALocalSave — local-first save（本机优先保存）, docs/adr/0056. Every app saves through the shell's
// broker, so this one layer gives the Journal, the Bible note and productivity-hub the same thing:
//   1. A notebook save (JSON with a `pages` array) is written to this device's IndexedDB FIRST and
//      answered {ok:true,local:true} — no network on the pen's path. It survives a reload, a crash
//      and a day offline.
//   2. Every config `offline.sync_ms` (read from the node at boot and on each return), and on
//      pagehide / hidden, the rows still dirty go to POST /api/save-pages: only the pages the node
//      lacks (packed, web/page-store.js), then a small skeleton. The node merges per page (last
//      writer wins) and commits atomically (lib/page-store.mjs).
//   3. Every request has a deadline (sync_timeout_ms, R19); a failure keeps the row dirty, says so
//      on the state line (R5) and is retried on the next tick — a save never waits on a sync.
// One row per tab and path: two tabs on two pages each send only their own changes, against the
// base each one read. A row left by a closed or crashed tab (no live `pa-tab-*` lock, or older than
// LS_ORPHAN_MS where locks are missing) is synced by the next tab that runs, oldest first.
// LS_ADDS (v2, docs/adr/0057): pending adds — strokes drawn on a copy shown before its read landed (held ink), one
// record per stroke, written once and deleted once the node has it. Never rewritten, so two tabs cannot clobber them.
const LS_DB='pa-local-save', LS_DB_VERSION=2, LS_ROWS='rows', LS_ADDS='adds';
const LS_TAB_LOCK='pa-tab-';
// GUESSED: twelve 5 s ticks. Only used where navigator.locks is missing (it is in iPadOS 15.4+).
const LS_ORPHAN_MS=60000;
// GUESSED: past a cold boot's first paint on an iPad; the idle callback usually fires sooner.
const LS_BOOT_IDLE_MS=3000;
const LS_KEEPALIVE_MAX=60000;   // a pagehide request may use keepalive only under the browsers' 64 KB budget
const LS_DEFAULTS={sync_ms:5000,sync_batch_bytes:1024*1024,sync_timeout_ms:20000};   // lib/offline.mjs OFFLINE_DEFAULTS until the node answers
const LS_HASH_CACHE_MAX=4000;
// GUESSED: twelve quiet retries at 5 s. Shorter shows a message for a blip that heals itself; longer
// leaves a real outage unsaid. Not a data risk either way: the note is on this device.
const LS_CALM_MS=60000;
const LS_TRANSIENT=new Set(['network','server-error','cancelled','timeout','demo_busy','error']);
// A save-pages POST the node refused BEFORE its atomic commit (web.mjs SAVE_PAGES_PATH route: 409 note_deleted, no_note,
// missing_pages; 400 bad_path, bad_data; lib/webutil.mjs bodyErrorResponse: 400, 408, 413; the auth gate: 401, 403; an
// unknown route: 404), as lsPost names them: nothing was written. The three 409s come as the node's own JSON (no status);
// the rest via relayHttpFail, and only with a 4xx status: a 5xx (the node's write_failed, or a proxy's 502/524 after the
// node committed) never counts. saveNode marks every other failure after its POST sent.
const LS_NOT_WRITTEN_409=new Set(['note_deleted','no_note','missing_pages']), LS_NOT_WRITTEN_4XX=new Set(['bad-request','too-large','unauthorized','not-found']);
const lsNotWritten=(r)=>!!r&&(LS_NOT_WRITTEN_409.has(r.code)&&r.status==null||LS_NOT_WRITTEN_4XX.has(r.code)&&r.status>=400&&r.status<500);
const LS_TXT_NOT_SYNCED='未同步，已保存在本机 · Not synced yet, saved on this device — 联网后自动同步 · it syncs by itself once connected';
const LS_TXT_TOO_LARGE='一页过大，未同步 · A page is too large to sync — 请把内容分到新页 · move some of it to a new page';
const LS_TXT_REFUSED='同步被拒绝 · Sync refused — 笔记仍在本机，请勿清除浏览器数据 · the note is still on this device; do not clear browser data';
// Broker kinds that read this app's notes ON THE NODE: its dirty notebooks are synced first (bounded).
const LS_NODE_READS=new Set(['note-search','note-text','summary-followup','note-page-image']);   // page texts remembered with their hash; cleared past this (a few notebooks' worth)
const lsIsNotebook=(path,text)=>/\.json$/.test(path)&&text.includes('"pages":[');
const lsKey=(uid,slug,path,tab)=>offKey(uid,slug,path)+'#'+tab;
const lsUpgrade=(db)=>{ for(const st of [LS_ROWS,LS_ADDS]) if(!db.objectStoreNames.contains(st)) db.createObjectStore(st,{keyPath:'key'}); };
// Pending adds per request: GUESSED, well under the node's ADD_MAX_STROKES (lib/page-store.mjs) and a quick upload.
const LS_ADDS_PER_POST=500;
const lsAddKey=(uid,slug,path,page,id)=>offKey(uid,slug,path)+'|'+page+'|'+id;
const lsTabId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);

// deps: db (offDb over LS_DB) or null; uid(); tab; now(); post(body,{keepalive,timeout}) → relay reply;
// fetchConfig() → the node's offline config or throws; state(patch) → PAOffline.syncState;
// noteNet(ok) → PAOffline.noteNet; liveTabs() → Set of live tab ids, or null with no locks API;
// setTimeout/clearTimeout; onTrigger(fn(reason)) wires pagehide/hidden/visible.
function makeLocalSave(d){
  const cfg={...LS_DEFAULTS}, readBase=new Map(), hashOf=new Map();
  let timer=null, running=null, failMine=false, lastSync=null, sentBytes=0;
  const later=d.setTimeout||((fn,ms)=>setTimeout(fn,ms)), cancel=d.clearTimeout||((t)=>clearTimeout(t));
  const pathKey=(slug,path)=>slug+'/'+path;
  const hash=(text)=>{ let h=hashOf.get(text); if(h) return h; if(hashOf.size>LS_HASH_CACHE_MAX) hashOf.clear(); h=psSha256(text); hashOf.set(text,h); return h; };
  async function refreshConfig(){
    try{ const c=await d.fetchConfig(); for(const k of Object.keys(LS_DEFAULTS)) if(Number.isInteger(c[k])&&c[k]>0) cfg[k]=c[k]; }
    catch(_){ /* the node did not answer: the last values stand; a failed sync says so on the line */ }
  }
  // `pre`: a key prefix (offKey(uid,slug,path?)). A scoped sync reads only the rows under it: every Bible save read the WHOLE
  // store (every notebook's full text) three times on the frame's main thread (owner iPad 2026-12-18: sluggish scroll).
  const readAll=(st,pre)=>(pre&&d.db.prefix?d.db.prefix(st,pre):d.db.all(st));
  const rowsOf=async(pred,pre)=>(await readAll(LS_ROWS,pre)).filter((r)=>r.uid===d.uid()&&pred(r)).sort((a,b)=>a.ts-b.ts);
  async function orphanTest(){
    const live=d.liveTabs?await d.liveTabs():null, now=d.now();
    return (r)=>r.tab!==d.tab&&(live?!live.has(r.tab):now-r.ts>LS_ORPHAN_MS);
  }
  // The rows this tab may sync now: its own, and those no live tab owns.
  async function syncable(pred,pre){
    const orphan=await orphanTest(), mine=await rowsOf(()=>true,pre);
    // A closed tab's synced copy goes only when this device holds a newer row of the same note: the newest one is what
    // an offline reopen shows, and the mirror may be older (nightly review 2026-12-12). A node read retires it (readRows).
    // TODO(R4 seam): this file is over budget; the row store (rowsOf, noteRows, peek, syncable, readRows) can move to its own part.
    const note=(r)=>offKey(r.uid,r.slug,r.path), newer=(r)=>mine.some((x)=>x!==r&&note(x)===note(r)&&x.ts>r.ts);
    for(const r of mine) if(!r.dirty&&orphan(r)&&newer(r)) await d.db.update(LS_ROWS,r.key,(cur)=>cur&&!cur.dirty?null:undefined);
    return mine.filter((r)=>r.dirty&&pred(r)&&(r.tab===d.tab||orphan(r)));
  }

  // ── one row → the node ───────────────────────────────────────────────────────────────────────
  // Calm failures (owner 2026-12-11: a red "server error" now and then while writing). The note is
  // already safe on this device, so a TRANSIENT failure (network, timeout, a busy or erroring node)
  // is retried quietly on the next tick; only after LS_CALM_MS of failing does the line say, calmly,
  // that it is not synced yet. A refusal no retry can fix (a bad page, too large) is said at once,
  // with what to do.
  let failingSince=0;
  const fail=(r)=>{
    const code=r&&r.code, now=d.now();
    if(!failingSince) failingSince=now;
    if(code==='network'){ d.noteNet(false); return 'unreachable'; }
    const lasting=!LS_TRANSIENT.has(code)&&!(r&&(r.status>=500||r.status===409||r.status===429));
    if(lasting){ failMine=true; d.state({sync:'',fail:(code==='too-large'?LS_TXT_TOO_LARGE:LS_TXT_REFUSED)+((r&&r.error)?' ('+r.error+')':'')}); }
    else if(now-failingSince>=LS_CALM_MS){ failMine=true; d.state({sync:'',fail:LS_TXT_NOT_SYNCED}); }
    return 'failed';
  };
  // Pages in batches under sync_batch_bytes; the last batch rides with the commit (`last`).
  const postBody=(body,opt)=>{ const text=JSON.stringify(body); sentBytes+=offBytes(text); return d.post(text,opt); };
  async function sendPages(path,list,last,opt){
    let batch={}, bytes=0;
    for(const p of list){
      const n=offBytes(p.text);
      if(bytes&&bytes+n>cfg.sync_batch_bytes){ const r=await postBody({path,pages:batch},opt); if(!r||!r.ok) return r; batch={}; bytes=0; }
      batch[p.hash]=p.text; bytes+=n;
    }
    return postBody({path,pages:batch,...last},opt);
  }
  const mapOf=(split,hashes)=>{ const m={}; split.pages.forEach((p,i)=>{ (m[p.at]||(m[p.at]={}))[p.id]=hashes[i]; }); return m; };
  // Each page's text version (its `hv`) beside its hash: the node's three-way text rule (web/copy-page.js cpMergeRef) reads
  // the version of this device's base page from it once the node has collected that page (review r2: after the node's
  // page collection, an ink-only save of a stale device put a deleted copy's text back). A page with no `hv`: none sent.
  const hvMapOf=(split)=>{ const m={}; for(const p of split.pages){ let v=null; try{ v=JSON.parse(p.text).hv; }catch(_){ v=null; /* an unreadable page: no version, the node merges two-way */ }
    if(typeof v==='string'&&v) (m[p.at]||(m[p.at]={}))[p.id]=v; } return m; };
  const baseHvOf=(row)=>{ if(row.sent) return row.sentHv||null; if(row.base==null) return null;
    try{ return hvMapOf(psSplit(JSON.parse(row.base))); }catch(_){ return null; /* an unreadable base: the node merges two-way */ } };
  function baseMapOf(row){
    if(row.sent) return row.sent;
    if(row.base==null) return null;
    let doc; try{ doc=JSON.parse(row.base); }catch(_){ return null; }
    const s=psSplit(doc); return mapOf(s,s.pages.map((p)=>hash(p.text)));
  }
  // → 'ok' | 'failed' | 'unreachable'
  // One notebook text → the node, merged there against `base` (its page map). Answers {r, split, hashes, all}.
  async function pushText(slug,path,text,base,opt,bhv){
    const doc=JSON.parse(text);
    const split=psSplit(doc), hashes=split.pages.map((p)=>hash(p.text));
    const known=new Set(); for(const at of Object.keys(base||{})) for(const h of Object.values(base[at])) known.add(h);
    const all=split.pages.map((p,i)=>({hash:hashes[i],text:p.text}));
    const skel=split.split?psSkeletonText(split,hashes):text;
    const commit=bhv?{skel,base,bhv}:{skel,base};
    sentBytes=0;
    const wire=offDataPath(slug,path);   // the broker's appData namespace (web/offline-sync.js)
    let r=await sendPages(wire,all.filter((p)=>!known.has(p.hash)),commit,opt);
    if(r&&!r.ok&&r.code==='missing_pages'&&Array.isArray(r.missing)){   // the node lacks pages this device thought it had (another device, a first save by pages)
      const want=new Set(r.missing); r=await sendPages(wire,all.filter((p)=>want.has(p.hash)),commit,opt);
    }
    return {r,split,hashes,all};
  }
  async function syncRow(row,opt){
    let got; try{ got=await pushText(row.slug,row.path,row.text,baseMapOf(row),opt,baseHvOf(row)); }
    catch(err){ return fail({code:'bad_data',error:'本机副本无法解析 · the copy on this device is unreadable'}); }
    const {r,split,hashes,all}=got;
    if(r&&!r.ok&&r.code==='note_deleted'){ await d.db.update(LS_ROWS,row.key,(cur)=>cur&&cur.rev===row.rev?null:undefined); return 'ok'; }   // deleted on the node: never resurrected
    if(!r||!r.ok) return fail(r);
    const sent=mapOf(split,hashes);
    // One transaction, keyed on the row's revision: a save that landed under the POST keeps its text
    // and stays dirty (only its base advances). A synced orphan row stays, clean: it is this device's newest copy
    // for an offline reopen until a node read or a newer row retires it (syncable, readRows; GPT review 2026-12-12).
    await d.db.update(LS_ROWS,row.key,(cur)=>!cur?undefined:{...cur,sent,sentHv:hvMapOf(split),base:null,dirty:cur.rev!==row.rev});
    lastSync={path:row.path,bytes:sentBytes,pages:all.length};   // what this sync put on the wire (the ADR's measurement)
    return 'ok';
  }
  // Sync the rows `pred` picks, oldest first; a path stops at its first failure (a later row of
  // the same path must not overtake an earlier one).
  // Pending adds go first, one request per note: the node joins each stroke unless it holds its id or a tombstone
  // for it (lib/page-store.mjs applyAdds), so sending one twice — a retry, two tabs — changes nothing. A note not
  // on the node yet keeps its strokes here; a deleted note drops them (it was deleted on purpose).
  async function syncAdds(pred,opt,pre){
    const all=(await readAll(LS_ADDS,pre)).filter((r)=>r.uid===d.uid()&&pred(r)), byPath=new Map();
    for(const r of all){ const k=r.slug+'/'+r.path; (byPath.get(k)||byPath.set(k,[]).get(k)).push(r); }
    let res='ok';
    const chunks=[]; for(const rows of byPath.values()){ let cur=[], bytes=0;   // under the node's per-request cap and the batch size (GPT r1)
      for(const r of rows){ const n=offBytes(JSON.stringify(r.item)); if(cur.length&&(cur.length>=LS_ADDS_PER_POST||bytes+n>cfg.sync_batch_bytes)){ chunks.push(cur); cur=[]; bytes=0; } cur.push(r); bytes+=n; }
      if(cur.length) chunks.push(cur); }
    for(const rows of chunks){
      const adds=Object.create(null); for(const r of rows) (adds[r.page]||(adds[r.page]=[])).push(r.item);   // no prototype: a page id is data (GPT r3)
      const r=await postBody({path:offDataPath(rows[0].slug,rows[0].path),adds},opt);
      if(r&&(r.ok||r.code==='note_deleted')){ for(const row of rows) await d.db.update(LS_ADDS,row.key,(cur)=>cur&&cur.ts===row.ts&&JSON.stringify(cur.item)===JSON.stringify(row.item)?null:undefined); continue; }   // a row replaced meanwhile (an undo's tombstone) stays for the next sync (GPT r2)
      if(r&&r.code==='no_note') continue;   // kept; the note's own first sync brings it, then these join
      res=fail(r); if(res==='unreachable') break;
    }
    return res;
  }
  async function syncWhere(pred,opt,pre){
    const rows=await syncable(pred,pre), stopped=new Set(); let res='ok';
    for(const row of rows){
      if(stopped.has(row.path)) continue;
      let one; try{ one=await syncRow(row,opt); }catch(err){ one=fail({code:'error',error:offMsg(err)}); }
      if(one!=='ok'){ stopped.add(row.path); res=one; if(one==='unreachable') break; }
    }
    if(res!=='unreachable'){ let addRes='ok'; try{ addRes=await syncAdds(pred,opt,pre); }catch(err){ addRes=fail({code:'error',error:offMsg(err)}); }   // the pending adds, after the rows (order does not matter: an id joins once)
      if(res==='ok') res=addRes; }
    if(res==='ok') failingSince=0;
    if(res==='ok'&&rows.length){ d.noteNet(true); if(failMine){ failMine=false; d.state({fail:''}); } }
    return res;
  }
  const opts=(keepalive)=>({keepalive,timeout:cfg.sync_timeout_ms});
  function syncNow(pred=()=>true,keepalive=false,pre=''){   // pre: see readAll; '' = every row
    if(!d.db) return Promise.resolve('no-db');
    const go=()=>(d.lock?d.lock(()=>syncWhere(pred,opts(keepalive),pre)):syncWhere(pred,opts(keepalive),pre));   // one sync across tabs where locks exist: an orphan is never replayed twice
    const p=(running?running.then(go,go):go()).finally(()=>{ if(running===p) running=null; schedule(pre); });   // one at a time per tab; only the tail clears the queue
    running=p;
    return p;
  }
  // After a scoped sync only its scope is re-checked: another note's dirty row armed the timer when it was saved, and the
  // timer's full sync re-checks every row. A save that just wrote a dirty row arms it without reading anything (arm).
  async function schedule(pre){
    if(timer||!d.db) return;
    let rows; try{ rows=(await syncable(()=>true,pre)).concat(await addsOf(()=>true,pre)); }catch(_){ return; /* the store failed: the next save reschedules */ }
    if(rows.length) arm();
  }
  function arm(){ if(!timer&&d.db) timer=later(()=>{ timer=null; syncNow(); },cfg.sync_ms); }

  const addsOf=async(pred,pre)=>(await readAll(LS_ADDS,pre)).filter((r)=>r.uid===d.uid()&&pred(r));
  // kind 'ink-add': strokes for one page of one note, kept on this device at once (one record each), then synced.
  async function addInk(slug,path,page,items){
    if(!imValidId(page)) return {ok:false,code:'bad-request',error:'页面编号错误 · bad page id'};
    const list=(Array.isArray(items)?items:[]).filter((s)=>s&&typeof s==='object'&&imValidId(s.id));
    const direct=async()=>{ const r=await postBody({path:offDataPath(slug,path),adds:{[page]:list}},opts(false));   // no store: straight to the node (GPT r3)
      return r&&r.ok?{ok:true,kept:list.length}:offNotKept(r); };   // no queue here: a network failure kept nothing, said in red (GPT 2026-12-16 #5)
    if(!d.db) return direct();
    try{ for(const item of list){ const key=lsAddKey(d.uid(),slug,path,page,item.id), del=item.del===true;
      await d.db.update(LS_ADDS,key,(cur)=>cur&&!del?undefined:{key,uid:d.uid(),slug,path,page,item,ts:d.now()}); } }   // written once; an undo's {id,del} replaces its own stroke's record
    catch(_){ return direct(); }   // the store refused (blocked upgrade, full): the node now, or a visible failure
    arm();
    return {ok:true,local:true,kept:list.length};
  }
  // The pending adds of one note joined to a text read for it (display and the pad's next save), so a reload or
  // a note switch shows them before the node has them. A page the text lacks: left to the node (it makes it again).
  async function withAdds(slug,path,r){
    if(!r||!r.ok||typeof r.text!=='string') return r;
    let rows=[]; try{ rows=await addsOf((x)=>slug===x.slug&&path===x.path,offKey(d.uid(),slug,path)+'|'); }catch(_){ return r; /* the store failed: the node's copy is the answer */ }
    if(!rows.length) return r;
    let doc; try{ doc=JSON.parse(r.text); }catch(_){ return r; }
    if(!doc||!Array.isArray(doc.pages)) return r;
    let n=0; for(const row of rows){ const pg=doc.pages.find((p)=>p&&p.id===row.page); if(pg) n+=imApplyAdds(pg,'strokes',[row.item]); }
    return n?{...r,text:JSON.stringify(doc)}:r;
  }

  // ── the broker's two hooks ───────────────────────────────────────────────────────────────────
  // kind 'save-data'. `direct()` is the old whole-file POST, used for anything not a notebook.
  async function save(slug,path,data,direct){
    const text=offText(data);
    if(!d.db||!lsIsNotebook(path,text)){
      if(!d.db) return direct();
      // A direct write (a tombstone, an index) lands after its slug's notebooks, and retires this path's
      // rows only once the node (or the offline queue) has it: a refused write erases nothing here.
      try{ await withDeadline(syncNow((r)=>slug===r.slug&&r.path!==path,false,offKey(d.uid(),slug,''))); }catch(_){ /* the store failed: the write below still goes */ }
      const res=await direct();
      if(res&&res.ok){ try{ for(const r of await noteRows(slug,path)) await d.db.del(LS_ROWS,r.key); }
        catch(_){ /* a row left behind syncs later; the node refuses it over a tombstone (note_deleted) */ } }
      return res;
    }
    const key=lsKey(d.uid(),slug,path,d.tab);
    try{
      const rb=readBase.get(pathKey(slug,path));
      await d.db.update(LS_ROWS,key,(prev)=>({key,uid:d.uid(),slug,path,tab:d.tab,text,ts:d.now(),dirty:true,rev:(prev&&prev.rev||0)+1,
        sent:prev?prev.sent:null,sentHv:prev?prev.sentHv:null,base:prev?prev.base:(rb==null?null:rb)}));
    }catch(err){ return pushMerged(slug,path,text,direct); }   // this device could not keep it (store blocked or full)
    arm();
    return {ok:true,local:true,bytes:offBytes(text)};
  }
  // kind 'save-node': a notebook write only the NODE may answer ok (the Journal's next-day move, docs/adr/0064): no row
  // kept here, no offline queue. This note's own rows go first; one still unsynced refuses. Once the POST left, only a
  // verdict lsNotWritten names is answered as is; EVERY other failure (network, timeout, a 5xx from a proxy, an unknown
  // code, no answer) carries sent:true: the node may hold the write. Known offline, the broker refused before this ran
  // (PAOffline.refuse). Merged by pages.
  // TODO(R4 seam): this file is over budget; the node pushes (pushText, pushMerged, saveNode) can move to their own part.
  async function saveNode(slug,path,data){
    const text=offText(data), mine=(r)=>slug===r.slug&&r.path===path;
    if(d.db){ let left=true; try{ await withDeadline(syncNow(mine,false,offKey(d.uid(),slug,path))); left=(await noteRows(slug,path)).some((r)=>r.dirty); }catch(_){ left=true; /* the store failed: unknown, so refused */ }
      if(left) return {ok:false,code:'not_synced',error:LS_TXT_NOT_SYNCED}; }
    const rb=readBase.get(pathKey(slug,path)); let base=null, bhv=null, got;
    if(rb!=null){ try{ const s=psSplit(JSON.parse(rb)); base=mapOf(s,s.pages.map((p)=>hash(p.text))); bhv=hvMapOf(s); }catch(_){ base=null; /* no base: the node merges every page stroke by stroke */ } }
    try{ got=await pushText(slug,path,text,base,opts(false),bhv); }catch(err){ return {ok:false,code:'bad_data',error:offMsg(err)}; }
    if(!got.r||!got.r.ok) return lsNotWritten(got.r)?got.r:{code:'error',error:'no answer',...got.r,ok:false,sent:true};
    readBase.set(pathKey(slug,path),text);
    if(d.db) try{ for(const r of await noteRows(slug,path)) await d.db.update(LS_ROWS,r.key,(cur)=>cur&&!cur.dirty?null:undefined); }
      catch(_){ /* an older clean row left here: a node read retires it (readRows); the node holds the write */ }
    return {ok:true,node:true,bytes:offBytes(text)};
  }
  // A notebook this device cannot keep: straight to the node, still MERGED by pages against what was read (GPT r2-r4).
  // Unreachable: the offline queue, as before. On success the base moves to what was sent, so a page deleted next is
  // deleted, not kept as the node's own.
  async function pushMerged(slug,path,text,direct){
    const rb=readBase.get(pathKey(slug,path)); let base=null, bhv=null;
    if(rb!=null){ try{ const s=psSplit(JSON.parse(rb)); base=mapOf(s,s.pages.map((p)=>hash(p.text))); bhv=hvMapOf(s); }catch(_){ base=null; /* no base: the node keeps every page it has */ } }
    let got=null; try{ got=await pushText(slug,path,text,base,opts(false),bhv); }catch(_){ got=null; /* unparsable: the whole-file path reports it */ }
    if(got&&got.r&&got.r.ok){ readBase.set(pathKey(slug,path),text); return {ok:true,bytes:offBytes(text)}; }
    if(got&&got.r&&got.r.code!=='network') return got.r;
    return direct();   // unreachable: the offline queue (its own merge on sync, rule A) keeps it; its own failure is loud
  }
  const withDeadline=(p)=>Promise.race([p,new Promise((res)=>later(()=>res('timeout'),cfg.sync_timeout_ms))]);
  // kind 'data'. Dirty rows for the path go first (bounded); what is still only here answers from here.
  // NEVER waits on a sync (owner 2026-12-11: slower loads since v5.62): it reads this note's own rows
  // (a key-prefix read, not the whole store), answers a dirty one at once and lets the sync run behind.
  async function read(slug,path,call){
    if(!d.db||!/\.json$/.test(path)) return call();
    return withAdds(slug,path,await readRows(slug,path,call));
  }
  // This note's rows on this device, oldest first.
  const noteRows=async(slug,path)=>{ const pre=offKey(d.uid(),slug,path)+'#';
    return (d.db.prefix?await d.db.prefix(LS_ROWS,pre):await d.db.all(LS_ROWS)).filter((r)=>r.key.startsWith(pre)).sort((a,b)=>a.ts-b.ts); };
  // P4 (web/cache-first.js peek): the newest row as {text,ts,dirty}, the last dirty one first, or null. No sync, no read base.
  async function peek(slug,path){
    if(!d.db||!/\.json$/.test(path)) return null;
    let rows=[]; try{ rows=await noteRows(slug,path); }catch(_){ return null; /* the store failed: the mirror's copy (or none) answers */ }
    const dirty=rows.filter((r)=>r.dirty), r=dirty[dirty.length-1]||rows[rows.length-1];
    return r?{text:r.text,ts:r.ts,dirty:!!r.dirty}:null;
  }
  async function readRows(slug,path,call){
    const rowsNow=()=>noteRows(slug,path);
    let rows=[];
    try{ rows=await rowsNow(); }catch(_){ /* the store failed: the node's copy is the answer */ }
    const dirty=rows.filter((r)=>r.dirty), newest=rows[rows.length-1];
    if(dirty.length){ const t=dirty[dirty.length-1].text; readBase.set(pathKey(slug,path),t); syncNow((r)=>slug===r.slug&&r.path===path,false,offKey(d.uid(),slug,path)); return {ok:true,text:t,local:true}; }
    const r=await call();
    if(r&&r.ok&&r.offline&&newest&&!(r.ts>newest.ts)) return {ok:true,text:newest.text,local:true};   // unless the mirror's copy is the newer one
    // From the mirror (a read-ahead's fresh read): a synced row of this device is newer than the mirror, which no
    // local-first save updates (GPT review 2026-12-12). Display only: the rows stay until a node read replaces them.
    if(r&&r.ok&&r.local&&newest&&newest.ts>(r.ts||0)) return {ok:true,text:newest.text,local:true};   // only when newer than the mirror's row: a refreshed mirror wins (GPT r2)   // offline: this device's synced copy is newer than the old warm mirror
    if(r&&r.ok){
      readBase.set(pathKey(slug,path),r.text);
      if(r.offline||r.local) return r;   // the mirror's text, not the node's: no row is retired on it
      // A row saved (or first made) and synced while this read was in flight is newer than the text just read: kept,
      // and stamped after the mirror's write so an offline reopen still picks it (GPT review 2026-12-12 r2, r3).
      const seenRev=new Map(rows.map((x)=>[x.key,x.rev]));
      let after=rows, orphan=()=>false;
      try{ after=await rowsNow(); orphan=await orphanTest(); }catch(_){ /* the store or the locks did not answer: the rows read before stand, and only this tab's go */ }
      for(const row of after){ const mayGo=row.tab===d.tab||orphan(row), changed=seenRev.get(row.key)!==row.rev;
        await d.db.update(LS_ROWS,row.key,(cur)=>!cur||cur.dirty?undefined:(changed||cur.rev!==row.rev)?{...cur,ts:d.now()}:mayGo?null:undefined).catch(()=>{ /* a clean row kept: its base is replaced by readBase anyway */ }); }
      return r;
    }
    if(newest&&r&&(r.code==='network'||r.code==='offline')) return {ok:true,text:newest.text,local:true};
    return r;
  }
  // Before a kind that reads the note on the node (search, summary, ask): this app's notebooks land first.
  const flushSlug=(slug)=>d.db?withDeadline(syncNow((r)=>slug===r.slug,false,offKey(d.uid(),slug,''))):Promise.resolve('no-db');
  if(d.onTrigger) d.onTrigger((reason)=>{
    if(reason==='online') syncNow();
    else if(reason==='visible'){ refreshConfig(); syncNow(); }
    else syncNow(()=>true,true);   // pagehide / hidden: keepalive where the body fits
  });
  return { save, saveNode, read, peek, addInk, flushSlug, syncNow, refreshConfig, config:()=>({...cfg}), last:()=>lastSync,
    pending:async()=>d.db?(await syncable(()=>true)).length+(await addsOf(()=>true)).length:0 };
}
const LS_SAVE_PAGES_URL='/api/save-pages';   // lib/page-store.mjs SAVE_PAGES_PATH (pinned by test/local-save.test.mjs)
// One request with its own deadline (R19). A 409 missing_pages is an answer, not a failure: the node
// names the pages it lacks and the sync sends them. Everything else maps as every relay reply does.
async function lsPost(text,{keepalive,timeout}){
  const ac=new AbortController(), t=setTimeout(()=>ac.abort(),timeout);
  try{
    const r=await api(LS_SAVE_PAGES_URL,{method:'POST',headers:{'content-type':'application/json'},body:text,signal:ac.signal,keepalive:!!keepalive&&text.length<=LS_KEEPALIVE_MAX});
    if(r.status===409){ const j=await r.clone().json().catch(()=>null); if(j&&LS_NOT_WRITTEN_409.has(j.code)) return j; }
    if(!r.ok) return await relayHttpFail(r);
    return await r.json();
  }catch(err){ return relayNetFail(err,'save-pages'); }   // a timeout aborts: a network failure, retried next tick
  finally{ clearTimeout(t); }
}
const PALocalSave=(()=>{
  let db=null; try{ db=window.indexedDB?offDb(window.indexedDB,LS_DB,LS_DB_VERSION,lsUpgrade):null; }catch(_){ db=null; /* storage blocked (private mode): every save goes to the node as before */ }
  const tab=lsTabId(), locks=navigator.locks;
  if(locks) locks.request(LS_TAB_LOCK+tab,()=>new Promise(()=>{ /* held for this tab's life: its rows are not orphans */ })).catch(()=>{ /* no lock: LS_ORPHAN_MS decides */ });
  return makeLocalSave({ db, tab, uid:()=>UID, now:()=>Date.now(),
    post:lsPost,
    // R19: the config read has its own deadline.
    fetchConfig:async()=>{ const r=await api(SW_OFFLINE_CONFIG_URL,{signal:AbortSignal.timeout(LS_DEFAULTS.sync_timeout_ms)}); if(!r.ok) throw new Error('HTTP '+r.status); const c=await r.json(); PACacheFirst.take(c); return c; },   // + the cache-first switches (web/cache-first.js)
    state:PAOffline.syncState, noteNet:PAOffline.noteNet,
    lock:locks?(fn)=>locks.request('pa-local-save-sync',fn):null,
    liveTabs:locks?async()=>{ const q=await locks.query(); return new Set((q.held||[]).map((l)=>String(l.name)).filter((n)=>n.startsWith(LS_TAB_LOCK)).map((n)=>n.slice(LS_TAB_LOCK.length))); }:null,
    onTrigger:(fn)=>{
      window.addEventListener('online',()=>{ if(UID) fn('online'); });
      window.addEventListener('pagehide',()=>fn('hide'));
      document.addEventListener('visibilitychange',()=>fn(document.visibilityState==='visible'?'visible':'hide'));
    },
  });
})();
/* ══ PA_LOCAL_SAVE_END ══ */
