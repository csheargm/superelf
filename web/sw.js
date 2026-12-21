/* ══ PA_SW_BEGIN ══ */
// The service worker — the offline app bundle（离线应用包）, docs/plans/offline-first.md §1. Served by web.mjs at /sw.js
// with scope /. test/offline-sw.test.mjs runs this file in a harness. It stores what the page just loaded, in ONE cache
// named pa-<build>, and answers from it only when the network fails. It never decides a version: the shell posts
// {kind:'pa-bundle', build} after every load (web/sw-client.js), naming the build it loaded with (the footer, ADR 0026 §2),
// and that message creates the new cache and deletes the old ones. PAUpdate stays the one updater; this worker never
// calls skipWaiting on its own schedule (the shell asks, after the hand-off). Never cache-first for HTML (ADR 0026 §5):
// a stale shell served while online is the scar that rule exists for. The Bible corpus does not change with a release,
// so chapters are cache-first in a cache of their OWN (BIBLE_CACHE), named by the corpus version: a new build keeps it
// (owner iPad 2026-12-13: every release made the prefetch read all 1,189 chapters again).
const CACHE_PREFIX='pa-';
const BIBLE_PATH='/api/bible';
const PROBE_PATH='/pa-sw-probe';          // == lib/offline.mjs SW_PROBE_PATH (test/offline-sw.test.mjs pins both)
const BUNDLE_KIND='pa-bundle';            // == lib/offline.mjs PA_BUNDLE_KIND
const PROBE_KIND='pa-sw-probe';           // == lib/offline.mjs PA_SW_PROBE_KIND
const BIBLE_STATUS_KIND='pa-bible-status', BIBLE_DONE_KIND='pa-bible-done', SKIP_KIND='pa-skip';
const BIBLE_DONE_PATH='/__pa/bible-done'; // a synthetic entry: the corpus of this version is complete
// The corpus version: bump it when bible-data/ changes. test/offline-sw.test.mjs pins its translation names to
// lib/bible.mjs TRANSLATIONS, so a new translation set cannot ship under the old name. A new version is a new
// sw.js, so the new worker's activate drops the old version's cache.
const BIBLE_DATA_VERSION='bsb+cuv.1';
// NOT 'pa-': every worker up to v5.68 deletes each pa-* cache but its build's at a hand-off (adoptBuild), and one
// of those still runs until this worker takes over.
const BIBLE_CACHE_PREFIX='pa_bible-', BIBLE_CACHE=BIBLE_CACHE_PREFIX+BIBLE_DATA_VERSION;
const BIBLE_NOT_STORED_HEADER='x-pa-not-stored';   // == web/sw-client.js SW_NOT_STORED_HEADER: the chapter was served but not kept (quota)
const SHELL_URLS=['/','/manifest.webmanifest'];   // what a cold open needs before any app page
const OFFLINE_HTML='<!doctype html><meta charset="utf-8"><p style="font:15px system-ui;padding:24px">离线 · Offline — 此页尚未保存在本机 · this page is not saved on this device yet</p>';
const PROBE_CSP="sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'";
let build='';   // told by the shell; after a worker restart the one cache left names it (currentCache)
// The timed shell race (ADR 0060, cache-first P1). Switch off (no limits handed over, or 0) = today's network-first.
const CFG_KIND='pa-cfg';                  // == web/cache-first.js CF_CFG_KIND: the shell hands over its time limits
const FRESH_KIND='pa-fresh';              // == web/cache-first.js CF_FRESH_KIND: the next shell load waits for the node
const BUILD_HEADER='x-pa-build';          // == web.mjs BUILD_HEADER: the build an HTML answer was made by (URI-encoded)
// NOT 'pa-': adoptBuild deletes every pa-* cache but its build's, and the limits must outlive a release.
const CFG_CACHE='pa_cfg';
const CFG_PATH='/__pa/cfg';               // a synthetic entry: {shell_timeout_ms, read_timeout_ms, runs}
// runs (noteRun): a closed tab's entry goes once RUN_GRACE_MS old (a loading tab is not listed yet); at most RUNS_MAX are
// kept. GUESSED: a shell loads well within a minute; nobody keeps 32 tabs open. NO_BODY: a Response takes no body.
const RUN_GRACE_MS=60000, RUNS_MAX=32, NO_BODY=[204,205,304];
// A shell answered from the cache says so in its own page: the shell then loads app pages through this worker (the
// srcdoc route), since Chromium sends a sandboxed iframe's navigation past it (watched 2026-12-15) and the node would
// hand the old shell a new app page (attack 1). Found by web/sw-client.js SW_CACHED_SEL.
const CACHED_MARK='<meta name="pa-shell" content="cache">';
const STALE_HTML='<!doctype html><meta charset="utf-8"><p style="font:15px system-ui;padding:24px">已有新版本，请重新打开本应用 · A new version is out — reopen the app</p>';
let cfg=null;          // {shell, read, runs}; null until read from CFG_CACHE (a worker that restarted)
let freshNext=false;   // PAUpdate's reload: the next shell load waits for the node (read limit, not the race)
// The node's answer still on its way for a shell the cache answered. The next shell load takes it instead of asking
// again: Chromium answers one request per URL at a time (its cache lock), so a second ask on a slow link waits
// behind the first and can miss even the read limit (watched on the Mac mini 2026-12-15: a reload loop every 10 s).
let lateShell=null;   // {url, net, at}
// readyShell {url, res, at}: PAUpdate's reload by itself (ADR 0068 F1) gets the node's shell read whole BEFORE the page
// left, so the old page is never usable while the node is waited for. READY_SHELL_MS GUESSED: the reload follows in < 1 s.
let readyShell=null; const READY_SHELL_MS=10000;
const cacheName=(b)=>CACHE_PREFIX+b;
const paCaches=async()=>(await caches.keys()).filter((n)=>n.startsWith(CACHE_PREFIX));
async function currentCache(){ if(!build){ const names=await paCaches(); if(names.length) build=names[names.length-1].slice(CACHE_PREFIX.length); }
  return build?caches.open(cacheName(build)):null; }
const inBundle=(u)=>u.pathname==='/'||u.pathname==='/index.html'||u.pathname==='/manifest.webmanifest'||u.pathname.startsWith('/app/');
const abs=(p)=>self.location.origin+p;
// The newest pa-* cache that holds the URL: the current one first, then any left (a shell that
// loaded offline before the bundle message arrived still finds its pages). → {res, build} or null.
async function cachedAny(url){
  const cur=await currentCache(), hit=cur&&await cur.match(url,{ignoreVary:true}); if(hit) return {res:hit,build};
  for(const n of (await paCaches()).reverse()){ const h=await (await caches.open(n)).match(url,{ignoreVary:true}); if(h) return {res:h,build:n.slice(CACHE_PREFIX.length)}; }
  return null; }
const fromAnyCache=async(url)=>{ const h=await cachedAny(url); return h&&h.res; };
// The copy of ONE build, or null; a build with no cache is not created by looking.
async function hitIn(b,url){ if(!b||!(await caches.keys()).includes(cacheName(b))) return null;
  return (await (await caches.open(cacheName(b))).match(url,{ignoreVary:true}))||null; }
const buildOf=(res)=>{ const v=res&&res.headers&&res.headers.get(BUILD_HEADER); try{ return v?decodeURIComponent(v):''; }catch(_){ return ''; /* a malformed header names no build */ } };
const offlineResponse=()=>new Response(OFFLINE_HTML,{status:503,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});

// Switch off (today): network-first; stored on a 200; the cache answers ONLY when the network failed (a thrown fetch), or on
// a 304 the worker itself received (the browser's own conditional request). ids: {client: the asking page, result: the new page}.
async function bundleFetch(req,ids){ const c=await limits(), r=takeReady(req.url);
  if(r){ if(c.shell) await noteRun(ids.result||'',buildOf(r)||build,false); return r; } return c.shell?timedBundleFetch(req,c,ids):bundleFetchNet(req); }
const takeReady=(url)=>{ const r=readyShell; if(!r||r.url!==url) return null; readyShell=null; return Date.now()-r.at<READY_SHELL_MS?r.res:null; };
// → true once the node's shell is in hand within ms; a cached launch's request still running (lateShell) only if young and of `want`, the page's build (G1).
async function prepareShell(url,ms,want){ const u=new URL(url,self.location.origin), key=u.href.split('#')[0], c=await limits(), t0=Date.now(), late=lateShell&&lateShell.url===key&&t0-lateShell.at<Math.max(c.read,c.shell)?lateShell:null;
  if(u.origin!==self.location.origin||!(Number.isInteger(ms)&&ms>0)) return false; const ask=()=>fetch(new Request(key,{cache:'no-store',redirect:'manual'})).then(whole);
  let res=await within(late?late.net:ask(),ms).catch(()=>null); if(late&&res){ lateShell=null; if(typeof want==='string'&&want&&buildOf(res)!==want) res=await within(ask(),ms-(Date.now()-t0)).catch(()=>null); }
  if(!res||res.status!==200||(typeof want==='string'&&want&&buildOf(res)!==want)) return false; readyShell={url:key,res,at:Date.now()}; return true; }   // another build than the one decided on (a deploy since, an old instance): not ready, the page shows the line
// The limits the shell handed over, kept in CFG_CACHE for a worker that restarts; absent or unreadable: 0 (switch off).
const wholeMs=(v)=>Number.isInteger(v)&&v>=0?v:0;
async function limits(){
  if(cfg) return cfg; let v=null;
  try{ const r=(await caches.keys()).includes(CFG_CACHE)&&await (await caches.open(CFG_CACHE)).match(abs(CFG_PATH)); v=r?await r.json():null; }   // looked for, never created: the switch off leaves storage as today
  catch(_){ v=null; /* storage unreadable: the switch off, today's network-first */ }
  return cfg=cfg||{shell:wholeMs(v&&v.shell_timeout_ms),read:wholeMs(v&&v.read_timeout_ms),runs:v&&v.runs&&typeof v.runs==='object'?v.runs:{}};
}
async function saveCfg(){
  try{ await (await caches.open(CFG_CACHE)).put(abs(CFG_PATH),new Response(JSON.stringify({shell_timeout_ms:cfg.shell,read_timeout_ms:cfg.read,runs:cfg.runs}),{headers:{'content-type':'application/json'}})); }
  catch(_){ /* not kept (storage full): this worker holds the values until it stops; the next load hands them over again */ } }
async function setLimits(m){
  const c=await limits(); c.shell=wholeMs(m.shell_timeout_ms); c.read=wholeMs(m.read_timeout_ms);
  if(c.shell||c.read) return saveCfg();
  c.runs={}; await caches.delete(CFG_CACHE);   // switched off: storage back to today's (no pa_cfg); delete never creates
}
// runs[id] = {build, cached, at}: the shell page `id` runs; while it came from the cache, ITS app pages come from that build
// (attack 1). Per page, not per worker: a second tab on a newer shell must not unpin the first (nightly 2026-12-16).
// Kept with the limits for a worker that restarts. id '': a browser that names no resulting page; its pages read that.
async function noteRun(id,b,cached){
  const c=await limits(), r=c.runs[id]; if(r&&r.build===b&&r.cached===cached) return;
  c.runs[id]={build:b,cached,at:Date.now()}; await pruneRuns(c,id); await saveCfg(); }
const runOf=(c,id)=>c.runs[id||'']||(id&&c.runs[''])||null;
async function pruneRuns(c,keep){
  let live=null; try{ live=new Set((await self.clients.matchAll({includeUncontrolled:true})).map((x)=>x.id)); }catch(_){ live=null; /* not listed: only the cap forgets */ }
  const old=(id)=>Date.now()-(c.runs[id].at||0)>RUN_GRACE_MS, ids=()=>Object.keys(c.runs).filter((id)=>id!==keep);
  for(const id of ids()) if(live&&!live.has(id)&&old(id)) delete c.runs[id];
  for(const id of ids().sort((a,b)=>c.runs[a].at-c.runs[b].at).slice(0,Math.max(0,ids().length-RUNS_MAX+1))) delete c.runs[id];
}
// The body read whole, so a limit covers it as well as the headers: headers at once and a slow body must not outlast the
// limit while a copy waits (nightly 2026-12-16). A failed body read rejects as a failed fetch; a redirect passes as is.
async function whole(res){
  if(res.type==='opaqueredirect'||res.type==='opaque'||NO_BODY.includes(res.status)) return res;
  return new Response(await res.arrayBuffer(),{status:res.status,statusText:res.statusText,headers:plainHeaders(res)}); }
const plainHeaders=(res)=>{ const h=new Headers(res.headers); h.delete('content-length'); h.delete('content-encoding'); return h; };   // the body was read (decoded)
// A fetch under a time limit (0: none), headers AND body (whole). A navigation's request cannot take a signal, so it is only raced.
function limitedFetch(req,ms){
  if(!ms) return fetch(req);
  const ac=req.mode==='navigate'?null:new AbortController();
  let t; const timer=new Promise((_,rej)=>{ t=setTimeout(()=>{ if(ac) ac.abort(); rej(new Error('timed out after '+ms+' ms')); },ms); });
  return Promise.race([(ac?fetch(req,{signal:ac.signal}):fetch(req)).then(whole),timer]).finally(()=>clearTimeout(t)); }
// → the answer, or null when none came within ms (the request goes on; its late answer still fills the cache).
function within(p,ms){ let t; return Promise.race([p,new Promise((r)=>{ t=setTimeout(()=>r(null),ms); })]).finally(()=>clearTimeout(t)); }
// A 200 goes into the bundle only when it carries the bundle's build, or names none (the manifest): a late answer of a
// new release must never go into the old build's cache, or the next load pairs a new shell with old pages (ADR 0060 §2).
async function keep(url,res){
  const b=buildOf(res), c=await currentCache();
  try{ if(c&&(!b||b===build)) await c.put(url,res); }
  catch(_){ /* not stored (device full): the answer is served all the same, and the next load tries again */ } }
// Switch on (ADR 0060 §5-6): network-first with a time limit. The shell: past the limit, the cache of the same build
// answers. An app page while a cached shell runs: that build's copy first (pinnedPage). Any other page: past the
// limit, the cache answers only for the build of the shell running now, else the node is waited for.
async function timedBundleFetch(req,c,ids={}){
  const u=new URL(req.url), shell=u.pathname==='/'||u.pathname==='/index.html';
  const me=shell?(ids.result||''):(ids.client||''), run=shell?null:runOf(c,me);   // the shell this page runs under, if any
  if(run&&run.cached) return pinnedPage(req,run.build,c);
  const wait=shell&&freshNext?c.read:c.shell; if(shell) freshNext=false;
  const reuse=shell&&lateShell&&lateShell.url===req.url&&Date.now()-lateShell.at<Math.max(c.read,c.shell);
  const net=reuse?lateShell.net:fetch(req).then(whole);   // the limit below covers the body too
  if(shell) lateShell=null;
  if(!reuse) net.then((res)=>{ if(res.status===200) return keep(req.url,res.clone()); }).catch(()=>{ /* a thrown fetch: answered below from the cache */ });
  let res;
  try{ res=wait?await within(net,wait):await net; }
  catch(_){ return (await fallback(req.url,shell,c,me,run))||offlineResponse(); }
  if(res===null){
    await currentCache();   // names `build` after a worker restart
    const mine=shell||(run&&run.build===build);
    const hit=mine&&await hitIn(build,req.url);
    if(hit){ if(!shell) return hit; lateShell={url:req.url,net,at:Date.now()}; await noteRun(me,build,true); return marked(hit); }
    try{ res=await net; }catch(_){ return (await fallback(req.url,shell,c,me,run))||offlineResponse(); }
  }
  // A shell from a cache after a 304 is the node's own only when the 304 names that copy's build (web.mjs sends it); else
  // it is a cached shell, marked and pinned (nightly 2026-12-16: it went out unmarked, its app pages from the newest build).
  const h=res.status===304&&await cachedAny(req.url), same=h&&buildOf(res)===h.build&&!!h.build;
  if(h){ if(!shell) return h.res; await noteRun(me,h.build,!same); return same?h.res:marked(h.res); }
  if(shell) await noteRun(me,buildOf(res)||build,false);
  return res;
}
// The network failed (thrown): as today, the newest cache; a shell from it pins its build, a page prefers its shell's.
async function fallback(url,shell,c,me,run){
  const own=!shell&&run&&await hitIn(run.build,url); if(own) return own;
  const h=await cachedAny(url); if(!h||!shell) return h&&h.res;
  await noteRun(me,h.build,true); return marked(h.res); }
async function marked(res){ return new Response((await res.text()).replace(/<head(\s[^>]*)?>/i,(m)=>m+CACHED_MARK),{status:res.status,headers:plainHeaders(res)}); }   // the body is rewritten, decoded
// An app page while a shell from the cache runs (attack 1): the node's answer only when it is of that same build and
// comes within the shell limit (an app edited on the node still shows), else that build's copy, else the node under
// the read limit. A newer build's page is never handed to the old shell: a line asks to reopen instead.
async function pinnedPage(req,b,c){
  const net=limitedFetch(req,c.read).then(whole), same=(r)=>{ const rb=buildOf(r); return !rb||rb===b; };
  net.catch(()=>{ /* a thrown fetch: the copy answers below */ });
  let res=await within(net,c.shell).catch(()=>undefined);
  if(res&&res.status===304){ const h=await hitIn(b,req.url); if(h) return h; }   // the browser's own conditional request: answered from that build, as today
  if(res&&same(res)){ if(res.status===200) await keep(req.url,res.clone()); return res; }
  const hit=await hitIn(b,req.url); if(hit) return hit;
  if(res===null) res=await net.catch(()=>undefined); if(!res) return offlineResponse();
  if(!same(res)) return new Response(STALE_HTML,{status:503,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
  if(res.status===200) await keep(req.url,res.clone());
  return res;
}
async function bundleFetchNet(req){
  let res; try{ res=await fetch(req); }catch(err){ return (await fromAnyCache(req.url))||offlineResponse(); }
  if(res.status===200){ const c=await currentCache(); if(c) await c.put(req.url,res.clone()); }
  else if(res.status===304){ const hit=await fromAnyCache(req.url); if(hit) return hit; }
  return res;
}
// Cache-first: the corpus never changes within a version. A miss goes to the network and is stored
// on a 200; a network failure rejects as today (the broker's relay reports code:'network'). A store
// that fails (the device is full, the browser evicting) still serves the chapter; the answer then
// carries BIBLE_NOT_STORED_HEADER, so the shell's prefetch stops instead of reading on for nothing (R5).
async function bibleFetch(req){
  let c=null;
  try{ c=await caches.open(BIBLE_CACHE); const hit=await c.match(req.url,{ignoreVary:true})||await legacyChapter(req.url); if(hit) return hit; }
  catch(_){ c=null; /* the cache cannot be read (storage evicted or broken): the network answers, and the answer is marked not stored below */ }
  const res=await limitedFetch(req,(await limits()).read);   // a miss under the read limit (0: none, as before); past it the read fails as offline does
  if(res.status!==200) return res;
  try{ if(!c) throw new Error('cache unavailable'); await c.put(req.url,res.clone()); return res; }
  catch(err){ const h=new Headers(res.headers); h.set(BIBLE_NOT_STORED_HEADER,String(err&&err.name||err)); return new Response(res.body,{status:res.status,headers:h}); }
}
// A chapter still in a pa-<build> cache a move could not finish (the device full): served from there meanwhile.
async function legacyChapter(url){
  for(const n of await paCaches()){ const h=await (await caches.open(n)).match(url,{ignoreVary:true}); if(h) return h; }
  return null;
}
// Chapters an older worker stored in a pa-<build> cache move into BIBLE_CACHE before that cache goes, so the
// update to this worker reads none of them again. → the names of the caches a move could not empty: they are
// kept (with their chapters) until a later hand-off finishes the move (gpt-review: a full device lost them).
async function moveChapters(){
  let bible=null; const kept=new Set();   // opened at the first chapter found: a boot with nothing to move creates no cache
  const names=await paCaches();
  for(const [i,name] of names.entries()){
    const c=await caches.open(name);
    try{
      for(const req of await c.keys()){
        if(new URL(req.url).pathname!==BIBLE_PATH) continue;
        bible=bible||await caches.open(BIBLE_CACHE);
        if(!await bible.match(req.url,{ignoreVary:true})){ const res=await c.match(req,{ignoreVary:true}); if(res) await bible.put(req.url,res); }
        await c.delete(req);
      }
    }catch(err){ for(const n of names.slice(i)) kept.add(n); throw Object.assign(err,{kept}); }   // this cache and every one not reached yet (gpt-review r2)
  }
  return kept;
}
// The feature probe (web/sw-client.js): a sandboxed iframe navigates here. Only this worker
// answers (the node 404s the path), and the page it gets tells the shell it arrived.
const probeResponse=()=>new Response('<!doctype html><script>parent.postMessage({pa:\''+PROBE_KIND+'\'},\'*\')</script>',
  {status:200,headers:{'content-type':'text/html; charset=utf-8','content-security-policy':PROBE_CSP,'cache-control':'no-store'}});

self.addEventListener('fetch',(e)=>{
  const req=e.request;
  if(req.method!=='GET'||req.cache==='no-store') return;   // the hard rule: PAUpdate's question is never answered from a cache, and never stored
  const u=new URL(req.url);
  if(u.origin!==self.location.origin) return;
  if(u.pathname===PROBE_PATH) e.respondWith(probeResponse());
  else if(u.pathname===BIBLE_PATH) e.respondWith(bibleFetch(req));
  else if(inBundle(u)) e.respondWith(bundleFetch(req,{client:e.clientId||'',result:e.resultingClientId||''}));
  // every other /api/* and anything else: untouched (never cached — conversations, notes, uploads)
});

const tell=(client,m)=>{ if(client&&typeof client.postMessage==='function') client.postMessage(m); };
// The shell loaded with <build>: that cache becomes the bundle, filled with the shell itself (the
// page that registered us was not loaded through us), and every other pa-* cache goes.
async function adoptBuild(b,client){
  build=b;
  const name=cacheName(b);
  const c=await caches.open(name);
  let error='';
  try{ const lim=await limits(), run=runOf(lim,client&&client.id); if(!lim.shell) await c.addAll(SHELL_URLS); else if(!(run&&run.cached&&run.build===b&&await c.match(abs('/')))) await fillShell(c,b,lim.read); }   // a shell this cache just served THIS page is not read again
  catch(err){ error=String(err&&err.message||err); }   // offline with the same build: the cache already holds the shell; reported, never swallowed (R5)
  // Only the app shell goes with the build: the Bible chapters move to their own cache first. A failed move is
  // reported beside the bundle's answer (R5); the chapters it left are read again by the prefetch, never lost.
  let moveError='', kept=new Set();
  try{ kept=await moveChapters(); }catch(err){ moveError=String(err&&err.message||err); kept=err&&err.kept||new Set(await paCaches()); }
  if(!error) for(const n of await paCaches()) if(n!==name&&!kept.has(n)) await caches.delete(n);   // a shell not stored keeps the old one for offline opens (gpt-review r3)
  tell(client,{kind:BUNDLE_KIND,ok:!error,build:b,error,moveError});
}
// Switch on: the hand-off's copy of the shell, each read under the limit, and only of the build adopted (a stale shell
// names the old build while the node already runs a new one: that answer must not go into the old cache).
async function fillShell(c,b,ms){
  for(const p of SHELL_URLS){
    const res=await limitedFetch(new Request(abs(p)),ms), rb=buildOf(res);
    if(!res.ok) throw new TypeError('addAll: '+p+' HTTP '+res.status);
    if(rb&&rb!==b) throw new Error('the node runs build '+rb+', not '+b);
    await c.put(abs(p),res);
  }
}
// Whether the corpus is complete, and if not which chapters this device holds ('book:chapter'), so the
// prefetch asks only for the missing ones and picks up where the last open stopped.
async function bibleStatus(client){
  const c=await caches.open(BIBLE_CACHE);
  const done=!!await c.match(abs(BIBLE_DONE_PATH));
  const have=done?[]:(await c.keys()).map((r)=>new URL(r.url)).filter((u)=>u.pathname===BIBLE_PATH)
    .map((u)=>u.searchParams.get('book')+':'+u.searchParams.get('chapter'));
  tell(client,{kind:BIBLE_STATUS_KIND,done,build,version:BIBLE_DATA_VERSION,have});
}
// Only when this worker's cache holds every chapter the shell counted (`chapters`): a pass that began under another
// corpus version, or lost chapters to eviction, is not marked complete on the strength of an old inventory.
async function markBibleDone(bytes,chapters){
  const c=await caches.open(BIBLE_CACHE);
  const held=(await c.keys()).filter((r)=>new URL(r.url).pathname===BIBLE_PATH).length;
  if(!(Number(chapters)>0)||held<Number(chapters)) return;
  await c.put(abs(BIBLE_DONE_PATH),new Response(JSON.stringify({bytes:Number(bytes)||0,at:Date.now()}),{headers:{'content-type':'application/json'}}));
}
// A worker of a new corpus version drops the old version's chapters; the current version's stay.
async function dropOldBible(){
  for(const n of await caches.keys()) if(n.startsWith(BIBLE_CACHE_PREFIX)&&n!==BIBLE_CACHE) await caches.delete(n);
}
self.addEventListener('message',(e)=>{
  const m=e.data||{};
  if(m.kind===BUNDLE_KIND&&typeof m.build==='string'&&m.build) e.waitUntil(adoptBuild(m.build,e.source));
  else if(m.kind===BIBLE_STATUS_KIND) e.waitUntil(bibleStatus(e.source));
  else if(m.kind===BIBLE_DONE_KIND) e.waitUntil(markBibleDone(m.bytes,m.chapters));
  else if(m.kind===CFG_KIND) e.waitUntil(setLimits(m));
  else if(m.kind===FRESH_KIND&&typeof m.shell==='string') e.waitUntil(prepareShell(m.shell,m.ms,m.build).then((ready)=>tell(e.source,{kind:FRESH_KIND,ok:true,ready})));
  else if(m.kind===FRESH_KIND){ freshNext=true; tell(e.source,{kind:FRESH_KIND,ok:true}); }
  else if(m.kind===SKIP_KIND) e.waitUntil(self.skipWaiting());   // the shell's decision, after its own hand-off — never ours
});
self.addEventListener('activate',(e)=>e.waitUntil(Promise.all([self.clients.claim(),dropOldBible()])));
/* ══ PA_SW_END ══ */
