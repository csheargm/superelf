/* ══ PA_OFFLINE_BEGIN ══ */
// PAOffline — the shell's on-device write queue and warm set（本机写队列）, docs/plans/offline-first.md §2/§5.
// Apps run sandboxed with no storage of their own, so every note byte passes the shell's broker
// (kind 'data' / 'save-data'); this is where it goes when the node cannot be reached. IndexedDB
// `pa-offline`: `writes` (every save made with no node, in order, kept until session 3's sync
// confirms it) and `files` (the latest text per uid/slug/path — what a read answers offline).
// `files` is also filled by every successful online read and save (the warm set, capped by the
// node's config `offline.warm_files`, read at use time); a queued row is never trimmed.
// A failure that is not a network failure (a 4xx/5xx) is a real refusal and passes through
// untouched. No IndexedDB at all → reads pass through; a save the network refused answers the red offline-store (offNotKept).
const OFF_DB='pa-offline', OFF_DB_VERSION=1, OFF_WRITES='writes', OFF_FILES='files';
// 'this device', never 'this iPad': the same shell runs on a phone and a desktop (F5-6).
const OFF_TXT_OFFLINE='离线 · Offline — 保存在本设备 · saving on this device';
// Offline while the device itself has a network: the usual cause is the VPN (owner 2026-11-21: Tailscale
// quietly needed a re-sign-in). Shown only then, so a real no-network day keeps the short line.
const OFF_TXT_CHECK_VPN=' · 请检查 Tailscale 或节点 · check Tailscale or the node';   // 'or the node': a plain-LAN install has no VPN
const offTxtPending=n=>'待同步 '+n+' · '+n+' to sync';   // '· 待同步 3 · 3 to sync' (§5)
const OFF_TXT_SYNCING='同步中 · Syncing';     // online with a queue, the drain running (web/offline-sync.js)
const OFF_TXT_SYNC_FAIL='同步失败 · Sync failed — ';   // + the node's sentence; a tap on the line retries
const OFF_TXT_RETRY=' · 点按重试 · tap to retry';
const OFF_NEEDS_NODE='需要家中节点 · Needs the home node';
const OFF_TXT_FULL='本设备存储已满 · This device is full — 未保存 · not saved';
const OFF_TXT_NOT_KEPT='无法保存在本设备 · Could not keep it on this device';
const OFF_TXT_NOT_HERE='本设备上没有 · Not on this device — 联网后打开一次 · open it once online';
const OFF_WARM_KEY='pa_offline_warm';          // localStorage (PASW.remember): the warm cap from the last online read of the config
const OFF_ATTACH_KEY='pa_offline_attach';     // localStorage (PASW.remember): config attach_files from the last online read (web/offline-attach.js)
const OFF_LOCAL_ORIGIN_KEY='pa_local_origin';  // localStorage (PASW.remember): config local_origin from that same read, for a boot with no public node (web/offline-origin.js)
const OFF_TXT_HOME='家中节点 · Home node';
const OFF_FULL_MS=4000;   // the full line shows this long after it changes, then shrinks to a corner pill (tap shows it again)
const OFF_MINI_OFFLINE='离线 Offline';      // the line, briefly, when the broker's base switched to the home name (§6)
// Broker kinds that need the node (§5): answered with OFF_NEEDS_NODE while offline, so a component
// shows one honest sentence instead of a connection failure. Reads, writes, 'bible' (the worker's
// cache) and the device prefs are not here.
// attach-url is not here: it answers from this device's copy of a picture when it has one (web/offline-attach.js).
// save-node (the Journal's next-day move, docs/adr/0064): known offline, it is refused here before anything is sent.
const OFF_NODE_KINDS=new Set(['note-search','note-text','summary-followup','chat','ask','websearch','bible-search','upload','meal-photo','speech-start','note-page-image','save-node']);
const offKey=(uid,slug,path)=>uid+'/'+slug+'/'+path;
// A save that reached neither the node nor this device (no store, or not queued): its cause may be the network, but
// NOTHING was kept, so it must never be quiet (web/net-quiet.js hides these codes; OFF_NET_CODES is pinned to its
// NET_CODES by test/offline-queue.test.mjs). GPT review 2026-12-16 #5: with no device store the strokes or the note
// were only in memory and the page said nothing. 'offline-store' stays a red failure; the cause rides in the error.
const OFF_NET_CODES=Object.freeze(['offline','network','timeout']);
const offNotKept=(r)=>(!r||(r.ok!==true&&OFF_NET_CODES.includes(String(r.code||''))))?{ok:false,code:'offline-store',error:OFF_TXT_NOT_KEPT+' — '+((r&&(r.error||r.code))||'network')}:r;
const offText=(data)=>typeof data==='string'?data:JSON.stringify(data);
const offBytes=(text)=>new TextEncoder().encode(text).length;
const offIsQuota=(err)=>!!(err&&(err.name==='QuotaExceededError'||err.code===22));
const offMsg=(err)=>String((err&&err.message)||err||'unknown');
// Data tags (P5, ADR 0060; the switch is read through PACacheFirst.dataTag): a mirror row may hold `etag`, the node's tag for EXACTLY its
// text (the hash of the bytes, lib/data-etag.mjs). Invariant: a row's text never changes without its tag being set
// to the new text's tag or removed, so a 304 to that tag proves the node holds the row's text. Only a row read from
// the node (never queued, never a save) carries one.
// An older shell sharing this IndexedDB (a second tab or the home-screen app across a deploy, a rollback) knows no
// tag: its refresh spreads the row and swaps text, bytes and ts, so the etag field would survive beside text it does not
// name (review r1). So the tag is bound to the row it was given for: etagAt = ts and text length then; every old writer
// that changes the text stamps a new ts (origin/main revalidate swap) or puts a whole new row, so the binding breaks and
// the tag is never sent or trusted for that text.
const offTagAt=(row)=>row.ts+':'+(typeof row.text==='string'?row.text.length:-1);
const offTagged=(row,etag)=>{ const out={...row}; delete out.etag; delete out.etagAt; if(typeof etag==='string'&&etag){ out.etag=etag; out.etagAt=offTagAt(out); } return out; };
const offTagOf=(row)=>row&&typeof row.etag==='string'&&row.etagAt===offTagAt(row)?row.etag:'';   // '' = no tag for this text
// The reply an app gets: the tag stays in the shell (an answer with no tag is returned as is).
// The tag hints: {key: tag} in localStorage, read before a node read so the request carries the tag with no store
// row read first (a 530 KB row read cost WebKit 27 ms on an offline launch, measured on the Mac mini); only a key count
// (hintFor). Only a hint: a 304 is trusted only when the row itself holds that tag (read after the answer, as before).
// A hint whose row is gone is never sent (hintFor, review r2); one whose row holds other text costs one 304 round trip
// and then the 200, once: the miss drops it. A row dropped from the warm set drops its hint (review r1).
const OFF_TAGS_KEY='pa_data_tags';
const OFF_TAGS_MAX=200;   // GUESSED: 5x the default warm set (40 files); the oldest hints go first past it
function offHint(d,key,etag){ offHints(d,[[key,etag]]); }
function offHints(d,pairs){   // [[key, tag or '' to drop]]: one localStorage read and at most one write
  let m=d.recall(OFF_TAGS_KEY); m=m&&typeof m==='object'&&!Array.isArray(m)?m:{};
  let changed=false; for(const [key,etag] of pairs){ if(!etag&&!(key in m)) continue; delete m[key]; if(etag) m[key]=etag; changed=true; }
  if(!changed) return;
  const ks=Object.keys(m); for(const k of ks.slice(0,Math.max(0,ks.length-OFF_TAGS_MAX))) delete m[k];
  d.remember(OFF_TAGS_KEY,m);
}
const offHintOf=(d,key)=>{ const m=d.recall(OFF_TAGS_KEY); return m&&typeof m==='object'&&typeof m[key]==='string'?m[key]:''; };
const offPlain=(r)=>{ if(!r||r.etag===undefined) return r; const out={...r}; delete out.etag; return out; };
const offIsNotebook=(text)=>typeof text==='string'&&text.includes('"pages":[');   // the same test as web/local-save.js lsIsNotebook (R3: one shape)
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
    enqueue:async(row,key)=>{
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction([OFF_WRITES,OFF_FILES],'readwrite');
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error||new Error('Offline save aborted'));
        const files=tx.objectStore(OFF_FILES), prev=files.get(key);
        const added=tx.objectStore(OFF_WRITES).add({...row,kind:'save-data'});
        added.onsuccess=()=>files.put({...row,key,seq:added.result,queued:true,base:offBaseOf(prev.result)});
      });
    },
    del:(s,k)=>run(s,'readwrite',(o)=>o.delete(k)), all:(s)=>run(s,'readonly',(o)=>o.getAll()),
    // Rows whose key starts with `p` only (one note's rows): a read never loads every note's text.
    prefix:(s,p)=>run(s,'readonly',(o)=>o.getAll(typeof IDBKeyRange==='undefined'?undefined:IDBKeyRange.bound(p,p+'\uffff'))), count:(s,k)=>run(s,'readonly',(o)=>k===undefined?o.count():o.count(k)),   // k: the rows under that key (0 or 1), the value never read
    // Read-modify-write in ONE readwrite transaction (no save can land between the read and the write):
    // fn(row) → a row to put, null to delete, undefined to leave it. Resolves to what fn returned.
    update:async(s,k,fn)=>{ const db=await open(); const o=db.transaction(s,'readwrite').objectStore(s);
      return new Promise((resolve,reject)=>{ const g=o.get(k);
        g.onerror=()=>reject(g.error||new Error('IndexedDB request failed'));
        g.onsuccess=()=>{ let next; try{ next=fn(g.result); }catch(err){ reject(err); return; }
          if(next===undefined){ resolve(next); return; }
          const w=next===null?o.delete(k):o.put(next); w.onsuccess=()=>resolve(next); w.onerror=()=>reject(w.error||new Error('IndexedDB request failed')); }; }); } };
}
// The warm cap: the node's config while it answers (read at use time), remembered for a boot with no node.
async function offWarmCapRefresh(d,status){
  try{ const cfg=await d.fetchJson(SW_OFFLINE_CONFIG_URL); if(d.onConfig) d.onConfig(cfg);   // the cache-first switches ride this read (web/cache-first.js)
    if(Number.isInteger(cfg.warm_files)&&cfg.warm_files>0){ status.warm=cfg.warm_files; d.remember(OFF_WARM_KEY,cfg.warm_files); }
    if(Number.isInteger(cfg.attach_files)&&cfg.attach_files>0) d.remember(OFF_ATTACH_KEY,cfg.attach_files);
    if(typeof cfg.local_origin==='string') d.remember(OFF_LOCAL_ORIGIN_KEY,cfg.local_origin); }   // '' clears a name the config dropped
  catch(err){ status.error='config: '+offMsg(err); }   // the remembered cap (or none) stands; shown in status()
}
// A failure to warm never fails the online read/save it follows (the node holds the text); PAOffline keeps it in status.
const offWarmCap=(d,status)=>{ if(!status.warm){ const w=Number(d.recall(OFF_WARM_KEY)); status.warm=Number.isInteger(w)&&w>0?w:0; } return status.warm; };
// The base a queued write is merged against on sync (§4): the node's text as last read or saved
// online on this device — the row before the first queued write — carried along by later queued ones.
const offBaseOf=(prev)=>!prev?null:(prev.queued?(prev.base==null?null:prev.base):prev.text);
// The warm set: the latest text per path, the oldest non-queued rows dropped past the cap; a queued row never.
// etag (P5): the node's tag for exactly this text, only from a node read; a row put without one holds none.
async function offMirror(d,status,uid,slug,path,text,queued,etag){
  const key=offKey(uid,slug,path), ts=d.now();
  const row={uid,slug,path,text,bytes:offBytes(text),ts};
  if(queued) await d.db.enqueue(row,key);
  else await d.db.put(OFF_FILES,offTagged({...row,key,queued:false,base:null},etag));
  if(etag||(d.tagOn&&d.tagOn())) offHint(d,key,queued?'':etag);   // switch off and no tag: no hint is touched
  await offTrim(d,status).catch((err)=>{ status.error='warm trim: '+offMsg(err); });
}
async function offTrim(d,status){
  const cap=offWarmCap(d,status); if(!cap) return;
  const n=await d.db.count(OFF_FILES); if(n<=cap) return;
  const rows=(await d.db.all(OFF_FILES)).filter((r)=>!r.queued).sort((a,b)=>a.ts-b.ts);
  const gone=rows.slice(0,n-cap); for(const r of gone) await d.db.update(OFF_FILES,r.key,(cur)=>cur&&!cur.queued&&cur.ts===r.ts?null:undefined);
  offHints(d,gone.map((r)=>[r.key,'']));   // no copy, no hint: a hint without its row costs a 304 and then the 200 (review r1)
}
// The one line (§5): offline → the word and the count; online → the drain's state (syncing, a
// failure with tap-to-retry) or the count while nothing syncs (never 'Syncing' with no sync running, R14);
// 'Home node' for a moment after the base switched to the home name (web/offline-origin.js).
function offLineText(status,deviceOnline){   // deviceOnline: navigator.onLine — the phone has a network, the node is still unreachable
  const n=status.pending, count=n?offTxtPending(n):'';
  if(status.net==='offline') return OFF_TXT_OFFLINE+(deviceOnline?OFF_TXT_CHECK_VPN:'')+(n?' · '+count:'');
  if(status.home) return OFF_TXT_HOME+(n?' · '+count:'');
  if(status.sync==='syncing') return OFF_TXT_SYNCING+(n?' · '+count:'');
  if(status.fail) return OFF_TXT_SYNC_FAIL+status.fail+OFF_TXT_RETRY;
  if(status.told) return status.told;   // a settings line (web/offline-prefs.js): no "tap to retry", a tap would not re-send it
  return count;
}
// The corner pill the line shrinks to: '' hides it (a sync failure never shrinks: it needs a tap).
function offMiniText(status){
  const n=status.pending?' · '+status.pending:'';
  if(status.net==='offline') return OFF_MINI_OFFLINE+n;
  return status.pending?'⇅'+n:'';
}
// deps: db → offDb(...) or null (no IndexedDB: pass-through); uid() → the signed-in user; now();
// onLine() → navigator.onLine; line() → #offLine or null; fetchJson(url) (authenticated) or throws;
// remember(k,v)/recall(k) → PASW's per-device memory; onNet(fn) → fn(true|false) on online/offline.
function makeOffline(d){
  const status={net:'online',pending:0,warm:0,error:'',sync:'',fail:'',told:'',home:false};
  const offline=()=>status.net==='offline';
  let shown='', timer=null, toldNet='online';
  const later=d.setTimeout||((fn,ms)=>setTimeout(fn,ms)), cancel=d.clearTimeout||((t)=>clearTimeout(t));
  // Full line first, then the corner pill after OFF_FULL_MS so it never sits over the app (a tap on the pill shows it again).
  function shrink(el){ const mini=status.fail?'':offMiniText(status); if(status.fail||status.told) return;
    el.dataset.mini=mini; el.classList.add('mini'); el.classList.toggle('on',!!mini); }
  function expand(el){ if(timer) cancel(timer); el.classList.remove('mini'); el.classList.toggle('on',!!el.textContent);
    timer=later(()=>{ timer=null; shrink(el); },OFF_FULL_MS); }
  // d.onNetChange(offline): the app frame and the pending settings hear each change of the network state (web/net-quiet.js).
  function tellNet(){ if(toldNet===status.net) return; toldNet=status.net; if(d.onNetChange) d.onNetChange(offline()); }
  function render(){ tellNet(); const el=d.line(); if(!el) return ''; const text=offLineText(status,!!(d.onLine&&d.onLine())); el.textContent=text;
    if(!el.onclick) el.onclick=()=>{ if(el.classList.contains('mini')) expand(el); else if(status.told){ status.told=''; render(); } };   // a settings line stays until read: a tap puts it away
    if(text!==shown){ shown=text; expand(el); } else if(el.classList.contains('mini')) shrink(el); else el.classList.toggle('on',!!text);
    return text; }
  const syncState=(patch)=>{ Object.assign(status,patch); render(); };   // the drain (web/offline-sync.js) reports here: sync/fail/pending/net; PAOrigin: home
  const noteNet=(ok)=>{ const was=status.net; status.net=ok?'online':'offline'; if(was!==status.net||!ok) render(); };   // !ok re-renders too: the device's own network may have changed (the Tailscale hint)
  const refuse=(kind)=>(offline()&&OFF_NODE_KINDS.has(kind))?{ok:false,code:'offline',error:OFF_NEEDS_NODE,text:OFF_NEEDS_NODE}:null;
  const mirror=(uid,slug,path,text,queued,etag)=>offMirror(d,status,uid,slug,path,text,queued,etag);
  const warm=(uid,slug,path,text,etag)=>mirror(uid,slug,path,text,false,etag).catch((err)=>{ status.error='warm set: '+offMsg(err); });
  // → {row} (row undefined for a path never mirrored) or null when the store could not answer (R5: the reason in status).
  const mirrorRow=async(uid,slug,path)=>{ try{ return {row:await d.db.get(OFF_FILES,offKey(uid,slug,path))}; }catch(err){ status.error='mirror: '+offMsg(err); return null; } };
  // kind 'data': the node first; with no network, the mirror; a path never read here is 'offline'.
  // A path still queued answers the MIRROR even online: this device holds the newest text until the
  // drain posts it, and warming the node's older file over the row would make the drain drop the
  // queued edit as 'superseded' (write()'s online save is the one route to that). A row the store
  // could not show is not warmed over either.
  // o.fresh(): a NOTEBOOK this device already holds (the warm mirror, not queued) answers from here AT ONCE, and the
  // node is asked behind it (owner iPhone log 2026-12-11: every day opened waited on the node, median 120 ms, worst
  // 1,399 ms, even for days already read). Only when the node's text differs is the mirror warmed and o.fresh(text)
  // called, so the app re-reads and repaints; an equal answer costs nothing. Opt-in per request (the Journal's note
  // reads): an app that never re-reads keeps node-first. A mirror copy is the node's text as last read or saved
  // here, so it is the right merge base for an edit made before the answer (web/local-save.js, per-page merge).
  // o.local too (the Journal's idle fill): that copy answers and the node is NOT asked behind it; the fill only fills
  // memory for fast scrolling, and the note opened is read from the node (owner iPad 2026-12-13: each fill read
  // downloaded the whole note again).
  // The tag a read may send for a row (P5): switch on, a row from the node, not queued (a queued text is this device's).
  const tagOn=()=>!!(d.tagOn&&d.tagOn());
  const tagFor=(row)=>tagOn()&&row&&!row.queued?offTagOf(row):'';
  // The hint, kept only while its row is still here (review r2): a row removed by code that keeps no hints (an older
  // shell's warm cap or refresh in a second tab, cleared site storage) would cost a 304 round trip and then the 200
  // (WebKit 390x844 on the mini, slow data link: +1.5 s). A key count reads no text, so the call still goes out with no
  // row read first; a store that cannot answer sends no tag (its copy could not answer a 304 either).
  async function hintFor(uid,slug,path){
    const key=offKey(uid,slug,path), tag=tagOn()?offHintOf(d,key):''; if(!tag) return '';
    let n=0; try{ n=await d.db.count(OFF_FILES,key); }catch(err){ status.error='mirror: '+offMsg(err); }
    if(n) return tag;
    offHint(d,key,''); return '';
  }
  async function read(slug,path,call,o){
    if(!d.db) return offPlain(await call());
    if(o&&o.local){ const got=await mirrorRow(d.uid(),slug,path), row=got&&got.row;   // the fill: any copy here answers, online or not, queued included (display only)
      if(row&&offIsNotebook(row.text)) return {ok:true,text:row.text,local:true,ts:row.ts}; }
    if(o&&o.fresh&&!offline()){ const got=await mirrorRow(d.uid(),slug,path), row=got&&got.row;
      if(row&&!row.queued&&offIsNotebook(row.text)){ revalidate(slug,path,call,row,o.fresh); return {ok:true,text:row.text,local:true,ts:row.ts}; } }
    const uid=d.uid(), tag=await hintFor(uid,slug,path);   // switch off: '' and call() as before
    let r=tag?await call(tag):await call(), got=null;
    if(r&&r.ok&&r.unchanged){   // 304: the node holds the bytes of that tag; the row answers only if it holds that tag (or is queued: below)
      got=await mirrorRow(uid,slug,path); const row=got&&got.row;
      if(row&&(row.queued||offTagOf(row)===tag)) r={ok:true,text:row.text,etag:tag};
      else { got=null; offHint(d,offKey(uid,slug,path),''); r=await call(); } }   // a stale hint: dropped, then read again, untagged
    if(r&&r.ok){
      noteNet(true); if(!got) got=await mirrorRow(uid,slug,path); const prev=got&&got.row;
      if(prev&&prev.queued) return {ok:true,text:prev.text,offline:true,ts:prev.ts};
      if(got&&!(o&&o.local)) await warm(uid,slug,path,r.text,r.etag);   // a fill read does not push the notes this device keeps for offline out of the warm set
      return offPlain(r);
    }
    if(!r||r.code!=='network') return r;
    noteNet(false);
    let row; try{ row=await d.db.get(OFF_FILES,offKey(uid,slug,path)); }catch(err){ return {ok:false,code:'offline',error:OFF_TXT_NOT_HERE+' ('+offMsg(err)+')'}; }
    return row?{ok:true,text:row.text,offline:true,ts:row.ts}:{ok:false,code:'offline',error:OFF_TXT_NOT_HERE};
  }
  // The node's answer behind a local one: network down → the line says offline; a refusal (signed out, 5xx) changes
  // nothing here (the next open asks again); a proven absence drops the copy and tells the app, which re-reads.
  function revalidate(slug,path,call,row,fresh){
    const uid=d.uid();
    const tag=tagFor(row);
    Promise.resolve().then(()=>tag?call(tag):call()).then(async(r)=>{
      // One conditional transaction: only the row this answer was asked for (same text, not queued) is replaced, so a
      // write queued meanwhile, or a newer answer already stored, is never rolled back by a late one (GPT review).
      const swap=(next)=>d.db.update(OFF_FILES,offKey(uid,slug,path),(cur)=>(cur&&!cur.queued&&cur.ts===row.ts&&cur.text===row.text)?next(cur):undefined);   // ts: this row's revision (every warm stamps a new one)
      if(r&&r.ok){ noteNet(true);
        if(r.unchanged||r.text===row.text){ if(r.etag&&r.etag!==offTagOf(row)&&await swap((cur)=>offTagged(cur,r.etag))) offHint(d,offKey(uid,slug,path),r.etag); return; }   // the same text: only its tag is kept (P5)
        if(await swap((cur)=>offTagged({...cur,text:r.text,bytes:offBytes(r.text),ts:d.now()},r.etag))){ if(r.etag||tagOn()) offHint(d,offKey(uid,slug,path),r.etag); fresh(r.text); } return; }   // new text: its own tag or none, never the old one
      if(r&&r.code==='network'){ noteNet(false); return; }
      if(r&&r.code==='not-found'&&(await swap(()=>null))===null){ offHint(d,offKey(uid,slug,path),''); fresh(null); }
    }).catch((err)=>{ status.error='refresh: '+offMsg(err); render(); });   // R5: the reason on the line's status; the copy shown stays the last known text
  }
  // kind 'save-data': the node first; with no network, the queue — and only a row that is really
  // in the queue earns ok:true (a full or broken store answers a failure, never a vacuous ok, R14).
  async function write(slug,path,data,call){
    if(!d.db) return offNotKept(await call());   // no store: a network failure kept nothing (never quiet)
    const uid=d.uid(), text=offText(data), r=await call();
    if(r&&r.ok){ noteNet(true); await warm(uid,slug,path,text); return r; }
    if(!r||r.code!=='network') return offNotKept(r);   // a timeout or an 'offline' answer is not queued: nothing kept
    noteNet(false);
    const bytes=offBytes(text);
    try{ await mirror(uid,slug,path,text,true); }
    catch(err){
      return offIsQuota(err)?{ok:false,code:'offline-full',error:OFF_TXT_FULL}:{ok:false,code:'offline-store',error:OFF_TXT_NOT_KEPT+' ('+offMsg(err)+')'};   // a device store fault, not the network: it stays a red failure (web/net-quiet.js)
    }
    status.pending++; render();
    return {ok:true,offline:true,bytes};
  }
  // Boot: the queued count for the line, the network as the browser sees it, then the warm cap.
  async function boot(){
    if(d.onLine&&d.onLine()===false) status.net='offline';
    if(d.db){ try{ status.pending=await d.db.count(OFF_WRITES); }catch(err){ status.error='queue: '+offMsg(err); } }
    render();
    if(d.db&&!offline()) await offWarmCapRefresh(d,status);
    return status.net;
  }
  if(d.onNet) d.onNet(noteNet);
  // P4 (web/cache-first.js peek): this device's mirror row for a path, or null. Reads only: no node, no warm, no line.
  const peek=async(slug,path)=>{ if(!d.db) return null; const got=await mirrorRow(d.uid(),slug,path), row=got&&got.row; return row?{text:row.text,ts:row.ts}:null; };
  return { read, write, peek, refuse, noteNet, boot, render, offline, syncState, db:d.db, status:()=>({...status}) };
}
const PAOffline=makeOffline({
  db:(()=>{ try{ return window.indexedDB?offDb(window.indexedDB):null; }catch(_){ return null; /* storage blocked (private mode): no queue, the broker works as before */ } })(),
  uid:()=>UID, now:()=>Date.now(), onLine:()=>navigator.onLine, line:()=>$('#offLine'),
  fetchJson:async(u)=>{ const r=await api(u); if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); },
  remember:PASW.remember, recall:PASW.recall, onConfig:(c)=>PACacheFirst.take(c), tagOn:()=>PACacheFirst.dataTag(),   // P5: read at each read
  onNet:(fn)=>{ window.addEventListener('online',()=>fn(true)); window.addEventListener('offline',()=>fn(false)); },
  onNetChange:(off)=>{ if(typeof paNetChanged==='function') paNetChanged(off); },   // web/offline-prefs.js
});
/* ══ PA_OFFLINE_END ══ */
