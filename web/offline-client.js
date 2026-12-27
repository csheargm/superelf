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
// Keep each editor's actual notebook or index snapshot. A shared mirror can
// tell us another editor saved, but not which pages this editor could delete.
// A list of reading ribbons is kept too: without the list this editor read, a removal looks like the
// other side's add and the merge puts the ribbon back (web/offline-merge.js mergeMarks, nightly 2026-12-27).
function offIsMarksText(text){
  if(text[0]!=='[') return false;
  try{ return mergeIsMarks(JSON.parse(text)); }catch(_){ return false; }   // not JSON: not a ribbon list, so nothing to remember
}
function offRemember(seen,key,text){
  if(typeof text==='string'&&(/"(?:entries|pages)"\s*:\s*\[/.test(text)||offIsMarksText(text))) seen.set(key,text);
  else seen.delete(key);
}
function offNeedsMerge(prev,seen){
  if(!prev) return false;
  if(prev.needsMerge||prev.prepared!=null) return true;
  return seen!=null?prev?.text!==seen:prev?.mergeSeq!=null;
}
function offBaseOf(prev,seen){
  if(prev?.queued) return prev.base??null;
  return seen??(prev?.mergeSeq==null?prev?.text:null)??null;
}
// The warm set: the latest text per path, the oldest non-queued rows dropped past the cap; a queued row never.
// etag (P5): the node's tag for exactly this text, only from a node read; a row put without one holds none.
async function offMirror(d,status,uid,slug,path,text,queued,etag,snapshot,seen){
  const key=offKey(uid,slug,path), ts=d.now();
  const row={uid,slug,path,text,bytes:offBytes(text),ts};
  let kept;   // the refusal the replaced queued row carried (enqueue)
  if(queued) kept=await d.db.enqueue(row,key,seen.get(key),queued==='during-sync');
  else {
    const warm=offTagged({...row,key,queued:false,base:null},etag);
    const {stored,newer}=await offStoreWarm(d.db,warm,snapshot);
    if(!stored){
      if(newer) offRemember(seen,key,newer.text);
      return newer;
    }
  }
  offRemember(seen,key,text);
  if(etag||(d.tagOn&&d.tagOn())) offHint(d,key,queued?'':etag);   // switch off and no tag: no hint is touched
  // The text is stored: a trim that gives no answer must not hold the save (R19); it goes on behind and reports in status.
  let timer;
  await Promise.race([offTrim(d,status).catch((err)=>{ status.error='warm trim: '+offMsg(err); }),new Promise((done)=>{ timer=setTimeout(done,OFF_TRIM_WAIT_MS); })]).finally(()=>clearTimeout(timer));
  return kept;
}
const OFF_MIRROR_WAIT_MS=1000;   // guessed: one row by its key answers in a few ms on a live store; a second is a store that is not answering
// One store call with a time limit (R19): it rejects with "<what> timed out" and the caller reports the reason.
// TODO(R4): this file is over 300 lines; split the read path (mirrorRow, hintFor, read, revalidate) into its own file.
const offWithin=(work,what,ms=OFF_MIRROR_WAIT_MS)=>{ let timer; return Promise.race([work,new Promise((_,reject)=>{ timer=setTimeout(()=>reject(new Error(what+' timed out')),ms); })]).finally(()=>clearTimeout(timer)); };
const OFF_TRIM_WAIT_MS=5000;   // guessed, as OFF_ENQUEUE_WAIT_MS (web/offline-db.js)
async function offTrim(d,status){
  const cap=offWarmCap(d,status); if(!cap) return;
  const n=await d.db.count(OFF_FILES); if(n<=cap) return;
  // Even an online save needs its mirror until the superseded log is drained.
  const files=await d.db.all(OFF_FILES);
  const pending=new Set((await d.db.all(OFF_WRITES)).map(r=>offKey(r.uid,r.slug,r.path)));
  const rows=files.filter(r=>!r.queued&&!pending.has(r.key)).sort((a,b)=>a.ts-b.ts);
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
  // Each editor knows which merge it saw. Reading in another tab must not
  // authorize deletion of pages this editor has never opened.
  const seen=new Map(), offlineIndexes=new Set();
  const disconnected=()=>d.onLine?.()===false;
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
  const warm=(uid,slug,path,text,etag,snapshot)=>offMirror(d,status,uid,slug,path,text,false,etag,snapshot,seen).catch((err)=>{ status.error='warm set: '+offMsg(err); });
  // → {row} (row undefined for a path never mirrored) or null when the store could not answer (R5: the reason in status).
  async function mirrorRow(uid,slug,path){
    try{ return {row:await offWithin(d.db.get(OFF_FILES,offKey(uid,slug,path)),'mirror lookup')}; }
    catch(err){ status.error='mirror: '+offMsg(err); return null; }
  }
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
    if(disconnected()) return localRead(d.uid(),slug,path);
    if(o&&o.local){ const got=await mirrorRow(d.uid(),slug,path), row=got&&got.row;   // the fill: any copy here answers, online or not, queued included (display only)
      if(row&&offIsNotebook(row.text)) return {ok:true,text:row.text,local:true,ts:row.ts}; }
    if(o&&o.fresh&&!offline()){ const got=await mirrorRow(d.uid(),slug,path), row=got&&got.row;
      if(row&&!row.queued&&offIsNotebook(row.text)){ offRemember(seen,row.key,row.text); revalidate(slug,path,call,row,o.fresh); return {ok:true,text:row.text,local:true,ts:row.ts}; } }
    const uid=d.uid(), tag=await hintFor(uid,slug,path);   // switch off: '' and call() as before
    // Start the lookup alongside the request, never gate the network on it.
    const readOrder=offReadOrder(), start=mirrorRow(uid,slug,path);
    let r=tag?await call(tag):await call();
    const got=await start, prev=got?.row;
    if(r?.ok&&r.unchanged){
      if(prev&&(prev.queued||offTagOf(prev)===tag)) r={ok:true,text:prev.text,etag:tag};
      else { offHint(d,offKey(uid,slug,path),''); r=await call(); }
    }
    if(r?.ok){
      noteNet(true);
      // The node no longer holds what the refused drain saw: the draft goes back through the merge, no direct POST (GPT review 2026-12-23).
      // Recorded on the draft even before the drain's refusal arrives (nodeMoved), so the drain never marks it direct afterwards.
      // A store that gives no answer must not hold the node's reply (R19, nightly 2026-12-24): the draft read a moment ago answers, as the warm below would.
      if(prev?.queued&&!prev.nodeMoved&&r.text!==prev.text&&r.text!==prev.base){
        const marked=await offWithin(d.db.update(OFF_FILES,offKey(uid,slug,path),(cur)=>cur?.queued&&cur.seq===prev.seq?{...cur,direct:false,nodeMoved:true}:undefined),'mirror update').then(()=>true,(err)=>{ status.error='mirror: '+offMsg(err); return false; });   // R5: the reason in status(); the marker is re-checked at the next read
        if(!marked) return {ok:true,text:prev.text,offline:true,ts:prev.ts};
      }
      if(got&&!o?.local){
        const newer=await warm(uid,slug,path,r.text,r.etag,{...got,readOrder});
        if(newer) return {ok:true,text:newer.text,...(newer.queued?{offline:true,ts:newer.ts}:{})};
      }
      if(slug==='notes'&&path==='journal.json') offlineIndexes.delete(offKey(uid,slug,path));
      return offPlain(r);
    }
    // A stalled request can time out AFTER the shell detected a disconnect.
    // Keep the normal read lock for slow online nodes, refusals and invalid data.
    if(r?.code!=='network'&&!((offline()||disconnected())&&r?.code==='timeout')) return r;
    return localRead(uid,slug,path);
  }
  async function localRead(uid,slug,path){
    noteNet(false);
    const got=await mirrorRow(uid,slug,path), row=got?.row;
    if(!got) return {ok:false,code:'offline',error:OFF_TXT_NOT_HERE+' ('+status.error+')'};
    if(row) offRemember(seen,row.key,row.text);
    if(row&&slug==='notes'&&path==='journal.json') offlineIndexes.add(row.key);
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
        if(await swap((cur)=>offTagged({...cur,text:r.text,bytes:offBytes(r.text),ts:d.now()},r.etag))){ if(r.etag||tagOn()) offHint(d,offKey(uid,slug,path),r.etag); offRemember(seen,row.key,r.text); fresh(r.text); } return; }   // new text: its own tag or none, never the old one
      if(r&&r.code==='network'){ noteNet(false); return; }
      if(r&&r.code==='not-found'&&(await swap(()=>null))===null){ offHint(d,offKey(uid,slug,path),''); fresh(null); }
    }).catch((err)=>{ status.error='refresh: '+offMsg(err); render(); });   // R5: the reason on the line's status; the copy shown stays the last known text
  }
  // TODO(R4 seam): extract write and queueWrite together into the offline queue module.
  // kind 'save-data': the node first; with no network, the queue — and only a row that is really
  // in the queue earns ok:true (a full or broken store answers a failure, never a vacuous ok, R14).
  async function write(slug,path,data,call,conditional=false){
    if(!d.db) return offNotKept(await call());   // no store: a network failure kept nothing (never quiet)
    const uid=d.uid(), text=offText(data);
    const key=offKey(uid,slug,path);
    // The queue cannot replay a revision condition. A guarded save requires a live acknowledgement.
    const kept={};   // .refusal: what the replaced queued row carried, read in the queue's own transaction
    const queue=reason=>conditional?offNotKept(null):queueWrite(uid,slug,path,text,reason,kept);
    const told=async()=>{ const result=await queue(true); return result.ok&&kept.refusal?kept.refusal:result; };   // queued, and a refusal the draft carries is said, never hidden behind ok
    const out=await offWithWriter(key,async()=>{
      // In airplane mode persist through the same transactional queue as a
      // network failure. A revision-guarded write still needs the server.
      if(disconnected()){ noteNet(false); return told(); }
      // A reconnect does not make a cached index current. Reconcile it via the existing queue.
      if(!conditional&&slug==='notes'&&path==='journal.json'&&(offlineIndexes.has(key)||offline())) return told();
      const snapshot=await mirrorRow(uid,slug,path);
      // The lookup gave no answer while drafts wait on this device: the merge guard cannot be checked, so no blind POST.
      // The queue's own transaction merges with the row; a store that stays silent fails there in bounded time (enqueue, web/offline-db.js).
      if(!snapshot&&status.pending>0&&!conditional) return told();   // a conditional save carries its own revision guard: its POST is safe
      // An unsent draft is reconciled by the drain (rule A against its base), never posted over: the node may hold edits
      // made elsewhere since. `direct`: the drain itself found the node unchanged and was refused (web/offline-sync.js).
      if(snapshot&&((snapshot.row?.queued&&!snapshot.row.direct)||offNeedsMerge(snapshot.row,seen.get(key)))){
        const result=await queue(true);
        return result.ok&&snapshot.row.refusal?snapshot.row.refusal:result;
      }
      const r=await call();
      if(r&&r.ok){ noteNet(true); if(snapshot) await warm(uid,slug,path,text,null,snapshot); return r; }
      if(!r||r.code!=='network') return offNotKept(r);
      noteNet(false);
      return queue(true);
    },()=>queue('during-sync'));
    if(out?.offline&&!offline()&&d.kick) d.kick();   // queued while the node answers: the drain sends it now, not at the next poll
    return out;
  }
  async function queueWrite(uid,slug,path,text,queued,kept={}){
    const bytes=offBytes(text);
    try{ kept.refusal=await offMirror(d,status,uid,slug,path,text,queued,null,false,seen); }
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
  kick:()=>{ if(typeof PASync!=='undefined') PASync.drain(); },   // web/offline-sync.js (defined after this file); drain() reports its own failures on the line
});
/* ══ PA_OFFLINE_END ══ */
