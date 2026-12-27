/* ══ PA_CACHE_FIRST_BEGIN ══ */
// PACacheFirst: time limits on reads, and the setting of the worker's timed shell race (ADR 0060, phase P1).
// Cache-first / 缓存优先 = show this device's copy at once, then ask the node. Time limit / 时间上限 = the most
// time a call may take before it gives up.
// The ONE reader of the offline.* cache-first switches in web/ (ADR 0060 §4). Until the node answers, the
// reads use the node's LAST answer, remembered on this device; with none, the OFF values (today's behaviour).
// Rules (ADR 0060 §2): only a READ (GET or HEAD) gets a time limit; a write is never aborted by one. A read
// that runs out of time is aborted (no request left running) and rejects with code 'timeout' (relayNetFail
// turns it into a visible error, R5); it holds nothing else back (R19). The limit runs until the answer
// STARTS (the fetch resolves): a big photo on a slow link is not cut off half way.
// Deps come in so test/cache-first.test.mjs runs makeCacheFirst on fakes.
const CF_OFF=Object.freeze({shell_timeout_ms:0,read_timeout_ms:0,persist_storage:false,boot_last_app_first:false,bible_verses_first:false,journal_preview:false,data_etag:false,auto_update:false,update_poll_ms:0,update_ready_ms:0,update_commit_ms:0,bible_loading_ms:0});   // the switch off; its keys == lib/offline.mjs CACHE_FIRST_DEFAULTS (test pins). update_poll_ms 0: PAUpdate's own 15 min; update_*_ms 0: PAUpdate's own
const CF_REMEMBER_KEY='pa_cache_first';   // localStorage: the node's last answer, for the reads of a boot before the node answers
const CF_CFG_KIND='pa-cfg';               // == web/sw.js CFG_KIND: the shell hands the worker its time limits
const CF_FRESH_KIND='pa-fresh';           // == web/sw.js FRESH_KIND: the next shell load waits for the node (an update reload)
// PAUpdate's reload waits this long for the worker to confirm the next load goes to the node. GUESSED: a worker
// answers a message in a few ms; past this the reload goes ahead (the update line simply shows again).
const CF_FRESH_ACK_MS=500;
const CF_FRESH_KEY='pa_cf_fresh';         // sessionStorage: this load follows an update reload (the loop breaker below)
const CF_TIMEOUT_CODE='timeout';
const CF_TIMEOUT_TXT='读取超时 · Read timed out';
const CF_FLAGS_KIND='cf-flags';           // == web/bible-first.inline.html KIND: an app asks which of its own switches are on (test pins)
const CF_LONG_READ='longRead';            // an init flag: this read does its own long work on the node (web search) and keeps no limit here
// A browser timer holds at most 2^31-1 ms (a fact of setTimeout, not measured here); a longer wait overflows and fires
// at once, again and again (the update poll). A larger setting is used as this most; less CF_FRESH_ACK_MS, which prepare adds.
const CF_TIMER_MAX_MS=2147483647-CF_FRESH_ACK_MS;
const cfMs=(v)=>Number.isInteger(v)&&v>=0?Math.min(v,CF_TIMER_MAX_MS):null;
// The node's config (or a remembered copy) → the three settings; anything missing or malformed is the OFF value.
function cfClean(raw){
  const o={...CF_OFF}; if(!raw||typeof raw!=='object') return o;
  for(const k of ['shell_timeout_ms','read_timeout_ms','update_poll_ms','update_ready_ms','update_commit_ms','bible_loading_ms']) if(cfMs(raw[k])!=null) o[k]=cfMs(raw[k]);
  for(const k of Object.keys(CF_OFF)) if(typeof CF_OFF[k]==='boolean'&&typeof raw[k]==='boolean') o[k]=raw[k];   // the on/off switches
  return o;
}
const CF_PEEK_OFF='off', CF_PEEK_MISS='not-here';
// The device's newest text for a path, as the broker's read would pick it with no node (web/local-save.js readRows):
// a dirty local row first (an edit not yet on the node), else the newer of the newest local row and the mirror's row.
// row: {text,ts,dirty} from PALocalSave.peek; m: {text,ts} from PAOffline.peek. Either may be null.
function cfPeekPick(row,m){
  const pick=row&&(row.dirty||!m||row.ts>(m.ts||0))?row:m;
  return pick&&typeof pick.text==='string'?{ok:true,text:pick.text,local:true,peek:true}:{ok:false,code:CF_PEEK_MISS};
}
const cfIsRead=(opt)=>{ const m=String(opt&&opt.method||'GET').toUpperCase(); return m==='GET'||m==='HEAD'; };
// deps: recall(key) / remember(key,value) → per-device JSON memory; session → sessionStorage or null; post(msg) → to the active worker (or nothing);
// ask(msg,ms) → the worker's reply or null by ms; standalone() → a home-screen app; storage → navigator.storage or null;
// setTimeout/clearTimeout.
function makeCacheFirst(d){
  let cfg=cfClean(d.recall(CF_REMEMBER_KEY)), persistAsked=false;
  const takers=[];   // onTake(fn): told after each config answer (web/update.js re-arms its poll when the interval changed)
  const status={persist:'',error:'',timeouts:0};
  // Start only the Home reads alongside the existing sign-in check.
  // No data is installed here. The normal loaders claim each response once.
  const pending=new Map();
  function prime(url,authorization,request){
    const controller=new AbortController();
    const response=request(controller.signal);
    response.catch(()=>{});   // may reject before the loader awaits it, or be discarded on sign-out
    pending.set(url,{authorization,controller,response});
  }
  function clearBoot(){
    for(const p of pending.values()) p.controller.abort();
    pending.clear();
  }
  // One read under the limit. fetchFn(url,init) is the browser's fetch; the init object is passed through
  // untouched when no limit applies (switch off, a write, a long read): exactly today's call.
  async function read(fetchFn,url,opt){
    const first=pending.get(url);
    if(first){
      pending.delete(url);
      if(!opt?.method&&first.authorization===opt?.headers?.authorization){
        if(opt.signal?.aborted) first.controller.abort();
        else opt.signal?.addEventListener('abort',()=>first.controller.abort(),{once:true});
        return first.response;
      }else first.controller.abort();
    }
    const ms=cfg.read_timeout_ms;
    if(!ms||!cfIsRead(opt)||(opt&&opt[CF_LONG_READ])) return fetchFn(url,opt);
    const ac=new AbortController(), outer=opt&&opt.signal;
    let late=false;
    const t=d.setTimeout(()=>{ late=true; ac.abort(); },ms);
    const onOuter=()=>ac.abort();
    if(outer){ if(outer.aborted) ac.abort(); else outer.addEventListener('abort',onOuter,{once:true}); }   // the caller's own cancel still cancels
    // The caller's signal stays wired after the answer starts: the body is read under ac.signal, so the caller's own
    // deadline (the offline re-check, PALocalSave.fetchConfig) must still cut a body that stalls. The listener goes
    // with the caller's signal ({once:true}); every caller passes a signal made for that one call.
    try{ return await fetchFn(url,{...(opt||{}),signal:ac.signal}); }
    catch(err){
      if(outer) outer.removeEventListener('abort',onOuter);   // failed: no body to cut
      if(!late) throw err;
      status.timeouts++;
      throw Object.assign(new Error(CF_TIMEOUT_TXT+' ('+ms+' ms)'),{code:CF_TIMEOUT_CODE});
    }
    finally{ d.clearTimeout(t); }
  }
  // The node's offline config, from a read the shell already makes (PAOffline at boot, PALocalSave at boot and on
  // each return to the page): no request of its own, so the switch off adds none.
  function take(raw){
    cfg=cfClean(raw); d.remember(CF_REMEMBER_KEY,Object.keys(CF_OFF).some((k)=>cfg[k])?cfg:null);   // off: nothing kept, as today
    d.post({kind:CF_CFG_KIND,shell_timeout_ms:cfg.shell_timeout_ms,read_timeout_ms:cfg.read_timeout_ms});
    persist();
    for(const fn of takers){ try{ fn(); }catch(_){ /* a listener's fault must not stop the hand-over; that listener keeps its old setting */ } }
  }
  // navigator.storage.persist() once per load in the home-screen app: WebKit spares a persisted origin from eviction.
  function persist(){
    if(!cfg.persist_storage||persistAsked||!d.standalone()||!d.storage||typeof d.storage.persist!=='function') return;
    persistAsked=true;
    Promise.resolve().then(()=>d.storage.persisted?d.storage.persisted():false)
      .then((p)=>p?true:d.storage.persist()).then((ok)=>{ status.persist=ok?'yes':'refused'; })
      .catch((err)=>{ status.persist='failed'; status.error='persist: '+String(err&&err.message||err); });   // kept for the state (R5): storage stays as it was, nothing breaks
  }
  // Before an update reload with the race on: the next shell load waits for the node (no stale shell, no reload loop).
  async function beforeReload(){
    if(!cfg.shell_timeout_ms) return false;
    try{ if(d.session) d.session.setItem(CF_FRESH_KEY,'1'); }catch(_){ /* not kept: the next boot may reload once more, then this tries again */ }
    return !!(await d.ask({kind:CF_FRESH_KIND},CF_FRESH_ACK_MS));
  }
  // PAUpdate's reload by itself (ADR 0068 F1): the worker reads the node's shell for url whole within ms and keeps it for
  // that reload. → true only when the worker says it is in hand (no worker, an older worker, a failure or past ms: false).
  // build: the node's build the reload is for; a launch's request still answering with another one is not taken (G1).
  async function prepare(url,ms,build){ const a=await d.ask(Object.assign({kind:CF_FRESH_KIND,shell:url,ms},build?{build}:{}),ms+CF_FRESH_ACK_MS); return !!(a&&a.ready===true); }
  // Right before that reload: the next boot follows an update reload (afterReload), as beforeReload marks it.
  function markFresh(){ try{ if(d.session) d.session.setItem(CF_FRESH_KEY,'1'); }catch(_){ /* not kept: the one-per-build mark still stops a second reload */ } }
  // Read once at boot, then cleared: true when this load followed an update reload. If the node was slower than even
  // the read limit, the shell came from the cache again; the boot check then shows the update line instead of
  // reloading, so a very slow link never reloads in a loop.
  function afterReload(){
    let v=false; try{ v=!!(d.session&&d.session.getItem(CF_FRESH_KEY)); if(v) d.session.removeItem(CF_FRESH_KEY); }catch(_){ v=false; /* storage blocked: treated as a first load */ }
    return v;
  }
  // P4 (web/note-launch.inline.html): an app's `peek` read answers from this device only, never the node. ls / off are
  // PALocalSave / PAOffline, passed at the call (they load after this file). Switch off: no store is read at all.
  async function peek(slug,path,ls,off){
    if(!cfg.journal_preview) return {ok:false,code:CF_PEEK_OFF};
    return cfPeekPick(await ls.peek(slug,path),await off.peek(slug,path));
  }
  // P3: the app-side switches by app (the key names stay in this file, R3), answered from this shell's memory, never the node,
  // so an app asks at each use. bible: offline.bible_verses_first; loadingMs: offline.bible_loading_ms (web/bible-first.inline.html).
  const flags=()=>({ok:true,bible:cfg.bible_verses_first,loadingMs:cfg.bible_loading_ms});
  return { read, prime, clearBoot, take, beforeReload, prepare, markFresh, afterReload, peek, flags, FLAGS_KIND:CF_FLAGS_KIND, raceOn:()=>cfg.shell_timeout_ms>0, bootFirst:()=>cfg.boot_last_app_first, dataTag:()=>cfg.data_etag, autoUpdate:()=>cfg.auto_update, pollMs:()=>cfg.update_poll_ms, readyMs:()=>cfg.update_ready_ms, commitMs:()=>cfg.update_commit_ms, onTake:(fn)=>{ takers.push(fn); }, settings:()=>({...cfg}), status:()=>({...status}) };
}
const PACacheFirst=makeCacheFirst({
  recall:(k)=>{ try{ return JSON.parse(localStorage.getItem(k)||'null'); }catch(_){ return null; /* blocked or unreadable: the OFF values */ } },
  remember:(k,v)=>{ try{ if(v==null) localStorage.removeItem(k); else localStorage.setItem(k,JSON.stringify(v)); }catch(_){ /* private mode or full: the next answer is taken again */ } },
  post:(m)=>{ if('serviceWorker' in navigator) navigator.serviceWorker.ready.then((r)=>{ if(r.active) r.active.postMessage(m); }); },
  ask:(m,ms)=>new Promise((resolve)=>{
    const sw=('serviceWorker' in navigator)?navigator.serviceWorker:null, w=sw&&sw.controller; if(!w) return resolve(null);
    let t=null; const on=(e)=>{ if(e.data&&e.data.kind===m.kind){ clearTimeout(t); sw.removeEventListener('message',on); resolve(e.data); } };
    t=setTimeout(()=>{ sw.removeEventListener('message',on); resolve(null); },ms);
    sw.addEventListener('message',on); w.postMessage(m);
  }),
  standalone:()=>!!(navigator.standalone||(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)),
  storage:navigator.storage||null,
  session:(()=>{ try{ return window.sessionStorage; }catch(_){ return null; /* blocked: no loop breaker memory, see afterReload */ } })(),
  setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:(t)=>clearTimeout(t),
});
/* ══ PA_CACHE_FIRST_END ══ */
