/* ══ PA_SW_BEGIN ══ */
// The service worker — the offline app bundle（离线应用包）, docs/plans/offline-first.md §1.
// Served by web.mjs at /sw.js with scope /. test/offline-sw.test.mjs runs this file in a harness.
//
// It stores what the page just loaded, in ONE cache named pa-<build>, and answers from it only
// when the network fails. It never decides a version: the shell posts {kind:'pa-bundle', build}
// after every load (web/sw-client.js), naming the build it loaded with (the footer, ADR 0026 §2),
// and that message is what creates the new cache and deletes the old ones. PAUpdate stays the one
// updater; this worker never calls skipWaiting on its own schedule (the shell asks, after the
// hand-off). Never cache-first for HTML (ADR 0026 §5): a stale shell served while online is the
// scar that rule exists for. The Bible corpus does not change with a release, so chapters are
// cache-first in a cache of their OWN (BIBLE_CACHE), named by the corpus version: a new build keeps
// it (owner iPad 2026-12-13: every release made the prefetch read all 1,189 chapters again).
const CACHE_PREFIX='pa-';
const BIBLE_PATH='/api/bible';
const PROBE_PATH='/pa-sw-probe';          // == lib/offline.mjs SW_PROBE_PATH (test/offline-sw.test.mjs pins both)
const BUNDLE_KIND='pa-bundle';            // == lib/offline.mjs PA_BUNDLE_KIND
const PROBE_KIND='pa-sw-probe';           // == lib/offline.mjs PA_SW_PROBE_KIND
const BIBLE_STATUS_KIND='pa-bible-status';
const BIBLE_DONE_KIND='pa-bible-done';
const SKIP_KIND='pa-skip';
const BIBLE_DONE_PATH='/__pa/bible-done'; // a synthetic entry: the corpus of this version is complete
// The corpus version: bump it when bible-data/ changes. test/offline-sw.test.mjs pins its translation names to
// lib/bible.mjs TRANSLATIONS, so a new translation set cannot ship under the old name. A new version is a new
// sw.js, so the new worker's activate drops the old version's cache.
const BIBLE_DATA_VERSION='bsb+cuv.1';
// NOT 'pa-': every worker up to v5.68 deletes each pa-* cache but its build's at a hand-off (adoptBuild), and one
// of those still runs until this worker takes over.
const BIBLE_CACHE_PREFIX='pa_bible-';
const BIBLE_CACHE=BIBLE_CACHE_PREFIX+BIBLE_DATA_VERSION;
const BIBLE_NOT_STORED_HEADER='x-pa-not-stored';   // == web/sw-client.js SW_NOT_STORED_HEADER: the chapter was served but not kept (quota)
const SHELL_URLS=['/','/manifest.webmanifest'];   // what a cold open needs before any app page
const OFFLINE_HTML='<!doctype html><meta charset="utf-8"><p style="font:15px system-ui;padding:24px">离线 · Offline — 此页尚未保存在本机 · this page is not saved on this device yet</p>';
const PROBE_CSP="sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'";
let build='';   // told by the shell; after a worker restart the one cache left names it (currentCache)

const cacheName=(b)=>CACHE_PREFIX+b;
const paCaches=async()=>(await caches.keys()).filter((n)=>n.startsWith(CACHE_PREFIX));
async function currentCache(){
  if(!build){ const names=await paCaches(); if(names.length) build=names[names.length-1].slice(CACHE_PREFIX.length); }
  return build?caches.open(cacheName(build)):null;
}
const inBundle=(u)=>u.pathname==='/'||u.pathname==='/index.html'||u.pathname==='/manifest.webmanifest'||u.pathname.startsWith('/app/');
const abs=(p)=>self.location.origin+p;

// The newest pa-* cache that holds the URL: the current one first, then any left (a shell that
// loaded offline before the bundle message arrived still finds its pages).
async function fromAnyCache(url){
  const cur=await currentCache();
  const hit=cur&&await cur.match(url,{ignoreVary:true});
  if(hit) return hit;
  for(const n of (await paCaches()).reverse()){ const h=await (await caches.open(n)).match(url,{ignoreVary:true}); if(h) return h; }
  return null;
}
const offlineResponse=()=>new Response(OFFLINE_HTML,{status:503,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});

// Network-first; stored on a 200; the cache answers ONLY when the network failed (a thrown fetch),
// or on a 304 the worker itself received (the browser's own conditional request, answered by us).
async function bundleFetch(req){
  let res;
  try{ res=await fetch(req); }
  catch(err){ return (await fromAnyCache(req.url))||offlineResponse(); }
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
  const res=await fetch(req);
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
  else if(inBundle(u)) e.respondWith(bundleFetch(req));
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
  try{ await c.addAll(SHELL_URLS); }
  catch(err){ error=String(err&&err.message||err); }   // offline with the same build: the cache already holds the shell; reported, never swallowed (R5)
  // Only the app shell goes with the build: the Bible chapters move to their own cache first. A failed move is
  // reported beside the bundle's answer (R5); the chapters it left are read again by the prefetch, never lost.
  let moveError='', kept=new Set();
  try{ kept=await moveChapters(); }catch(err){ moveError=String(err&&err.message||err); kept=err&&err.kept||new Set(await paCaches()); }
  if(!error) for(const n of await paCaches()) if(n!==name&&!kept.has(n)) await caches.delete(n);   // a shell not stored keeps the old one for offline opens (gpt-review r3)
  tell(client,{kind:BUNDLE_KIND,ok:!error,build:b,error,moveError});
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
  else if(m.kind===SKIP_KIND) e.waitUntil(self.skipWaiting());   // the shell's decision, after its own hand-off — never ours
});
self.addEventListener('activate',(e)=>e.waitUntil(Promise.all([self.clients.claim(),dropOldBible()])));
/* ══ PA_SW_END ══ */
