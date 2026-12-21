/* ══ PA_SW_CLIENT_BEGIN ══ */
// PASW — the shell's side of the offline app bundle（离线应用包）, docs/plans/offline-first.md §1/§8.
// Registers web/sw.js, hands it the build this page loaded with ({kind:'pa-bundle'}, after every
// load — the ONE thing that names a cache), prefetches the app pages and the Bible corpus in the
// background once online, and loads the app iframe by the route the worker can serve: `src` as
// always, or `srcdoc` (the shell fetches the page through the worker and hands it to the frame)
// when a probe shows the worker does not see the sandboxed iframe's navigation (iPadOS risk, §1).
// The frame's URL then lives in data-app, which frameRef() (web/index.html) reads before src.
// Timers and the DOM come in through deps, so test/offline-sw.test.mjs runs makeSwClient on fakes.
const SW_URL='/sw.js';
const SW_PROBE_URL='/pa-sw-probe';           // answered only by the worker (web/sw.js PROBE_PATH)
const SW_PROBE_MS=3000;                      // no probe page by then: the worker does not serve iframe navigations here
const SW_REPLY_MS=3000;                      // a worker that does not answer by then is treated as silent (fail closed: nothing assumed)
const SW_BUNDLE_KIND='pa-bundle';
const SW_PROBE_KIND='pa-sw-probe';
const SW_BIBLE_STATUS_KIND='pa-bible-status';
const SW_BIBLE_DONE_KIND='pa-bible-done';
const SW_SKIP_KIND='pa-skip';
const SW_OFFLINE_CONFIG_URL='/api/offline-config';   // lib/offline.mjs OFFLINE_CONFIG_PATH: read at every prefetch, never hard-coded
const SW_ROUTE_SRC='src', SW_ROUTE_SRCDOC='srcdoc';
const SW_CACHED_SEL='meta[name="pa-shell"][content="cache"]';   // finds web/sw.js CACHED_MARK: this shell came from the cache (ADR 0060; test pins both)
const SW_UID_KEY='pa_uid';                   // localStorage: who signed in last, for a boot with no node (ensureToken)
const SW_APPS_KEY='pa_apps';                 // localStorage: the app list from the last online load (loadApps)
const SW_FAMILY_KEY='pa_family';             // localStorage: {uid, name, apps} — the header name and Family Apps from the last online load (F5-7)
const SW_OPEN_FAILED_TXT='无法打开 · Could not open';
const swAppUrl=(uid,slug)=>`/app/${encodeURIComponent(uid)}/${encodeURIComponent(slug)}/`;
// The build id inside the footer line '<app name> · v<semver>+N · <build>' (web/update.js reads the same line).
const swBuildOf=(footer)=>{ const m=String(footer||'').match(/\bv\d[^ ]* · (.+)$/); return m?m[1].trim():''; };
const swBibleUrl=(b,c)=>'/api/bible?book='+b+'&chapter='+c;   // the broker's own chapter URL (web/index.html kind 'bible')
const swEsc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// deps: sw → navigator.serviceWorker or null; loaded() → the footer line; frame() → #fr;
// fetchText(url) → the HTML (any status, so the worker's offline page shows in the frame) or throws;
// fetchJson(url) → parsed JSON (authenticated) or throws; fetchBytes(url) → byte count or throws;
// probeFrame(url) → {remove(), contentWindow} a hidden sandboxed iframe; onMessage(fn(data, source)) → unsubscribe;
// storage → localStorage or null; setTimeout/clearTimeout; metered() → true on Save-Data / cellular;
// idle() → resolves when the page is idle; now() → ms (optional, tests).
// The feature probe: does the worker serve a sandboxed iframe's navigation? A hidden frame
// navigates to the URL only the worker answers; its page posts back. Silence by the deadline →
// the srcdoc route. Resolves with the route.
function swProbe(d){
  return new Promise((resolve)=>{
    let done=false, off=()=>{}, fr=null;
    const settle=(served)=>{ if(done) return; done=true; d.clearTimeout(t); off(); if(fr) fr.remove(); resolve(served?SW_ROUTE_SRC:SW_ROUTE_SRCDOC); };
    const t=d.setTimeout(()=>settle(false),SW_PROBE_MS);
    off=d.onMessage((m,src)=>{ if(m&&m.pa===SW_PROBE_KIND&&fr&&src===fr.contentWindow) settle(true); });   // only the probe frame: any other frame (an app, the Try it preview) could post this
    fr=d.probeFrame(SW_PROBE_URL);
  });
}
// openApp's one call: the frame takes the app by the route the probe chose. data-app names the
// page at once (frameSlug reads it), the HTML follows; a frame reused for another app meanwhile
// is left to that app.
// probe: '' while the route probe is undecided. preferDoc(probe) (ADR 0060 P2, switch on): the srcdoc route offline, or for
// the app opened before the sign-in and the probe are decided, so it still comes from the worker when the node is gone.
function swFrameLoad(d,route,uid,slug,probe){
  const url=swAppUrl(uid,slug), fr=d.frame();
  if(d.cachedShell&&d.cachedShell()) route=SW_ROUTE_SRCDOC;   // through the worker: the app page of THIS shell's build (attack 1)
  if(d.preferDoc&&d.preferDoc(probe)) route=SW_ROUTE_SRCDOC;
  if(route!==SW_ROUTE_SRCDOC){ fr.removeAttribute('srcdoc'); fr.removeAttribute('data-app'); d.loadSrc(fr,url); return url; }
  fr.removeAttribute('src'); fr.setAttribute('data-app',url);
  d.fetchText(url).then((html)=>{ if(fr.getAttribute('data-app')===url) d.loadDoc(fr,html); })
    .catch((err)=>{ if(fr.getAttribute('data-app')===url) d.loadDoc(fr,'<!doctype html><meta charset="utf-8"><p>'+SW_OPEN_FAILED_TXT+' — '+swEsc(err&&err.message||err)+'</p>'); });   // the reason reaches the user (R5)
  return url;
}
// F3-15 (owner 2026-11-23): a first visit no longer pulls all 1189 chapters at once. FIRST: the book
// being read (the last one the Bible asked the broker for, remembered per device; John before any) and
// today's daily reading. THEN the rest of the corpus, only once the page is idle and only off a metered
// link (no Save-Data, not cellular): a phone on mobile data stops at 'partial' and tries again next boot.
const SW_BIBLE_BOOK_KEY='pa_bible_book';     // localStorage: the 1-based book the Bible app last opened (broker kind 'bible')
// localStorage: where this account last READ the Bible on this device, {uid, book (1-based), chapter, at}. A MIRROR of the
// Bible's reading-history record (web/reading-history.inline.html onRecord: the same chapter, the same `at` that goes into
// reading.json), written by ONE caller: broker kind 'bible-place', from the Bible's own frame. A text request never writes it.
const SW_BIBLE_PLACE_KEY='pa_bible_place';
const swPlaceOk=(v)=>!!v&&typeof v==='object'&&Number.isInteger(v.book)&&v.book>0&&Number.isInteger(v.chapter)&&v.chapter>0&&Number.isFinite(v.at)&&v.at>0;
const SW_DEFAULT_BOOK=43;                    // John: the Bible app's first-ever chapter is John 3
const SW_IDLE_MS=30000;                      // no requestIdleCallback (Safari): wait this long before the bulk pass
// The reader comes first (owner iPad 2026-12-13: verses scrolled sluggishly for a while after an open). A chapter is
// fetched only when nobody touched, scrolled or typed in the shell or any app for SW_QUIET_MS (apps report input
// through PABusy, web/busy.inline.html), SW_BATCH at a time with SW_GAP_MS between. All three GUESSED, not measured:
// a reader's pause between scrolls is longer than 3 s, and 3 small reads then a pause keep each step short.
const SW_QUIET_MS=3000, SW_BATCH=3, SW_GAP_MS=300;
// A deferred hand-off (a new worker still loading) is tried again this often, this many times, so an open page
// does not stay on the old worker until a reload (gpt-review r4). Guessed: a slow phone installs well within 2 min.
const SW_RETRY_MS=30000, SW_RETRIES=4;
const SW_NOT_STORED_HEADER='x-pa-not-stored';   // == web/sw.js BIBLE_NOT_STORED_HEADER
const SW_INPUT_KIND='pa-input';              // == web/busy.inline.html INPUT: an app page saw the reader's input
const swSleep=(d,ms)=>d.sleep?d.sleep(ms):Promise.resolve();
// Resolves once the last input is SW_QUIET_MS old; waits again while input keeps coming (pause, then resume).
async function swQuiet(d){
  if(!d.lastInput) return;
  for(let since=d.now()-d.lastInput();since<SW_QUIET_MS;since=d.now()-d.lastInput()) await swSleep(d,SW_QUIET_MS-since);
}
const SW_DAY_MS=86400000;
// Today's daily reading, 1-based [book, chapter]: the SAME rule as the Bible app's dailyRead()
// (workspace/apps/bible/index.html — one chapter per day by day index since the epoch); test/offline-sw-client.test.mjs pins both.
function swDailyChapter(counts,now){
  const total=counts.reduce((a,n)=>a+n,0); if(!total) return null;
  let idx=Math.floor(now/SW_DAY_MS)%total;
  for(let b=0;b<counts.length;b++){ if(idx<counts[b]) return [b+1,idx+1]; idx-=counts[b]; }
  return null;
}
function swFirstChapters(counts,book,now){
  const b=Number.isInteger(book)&&counts[book-1]>0?book:SW_DEFAULT_BOOK, out=[];
  for(let c=1;c<=(counts[b-1]||0);c++) out.push([b,c]);
  const day=swDailyChapter(counts,now); if(day&&!out.some(([x,y])=>x===day[0]&&y===day[1])) out.push(day);
  return out;
}
// After an online boot: the app pages, then the Bible chapters this device does not hold yet, under the byte
// cap the node's config sets — read now, not at load. The worker keeps the chapters across releases and
// remembers a finished corpus, so a later boot asks once and moves on; a boot after a stop asks only for what
// is still missing. A stop short of the end is never reported as done (R14). The cap counts this pass's bytes.
// ctx: status (shared), ask(msg,kind) → the worker's reply or null, worker() → active or null.
async function swPrefetch(d,ctx,uid){
  const {status}=ctx;
  if(status.worker!=='ready'||!uid) return status.bible='skipped';
  let cfg; try{ cfg=await d.fetchJson(SW_OFFLINE_CONFIG_URL); }catch(err){ status.bible='no-config'; status.error=String(err&&err.message||err); return status.bible; }
  // apps: this user's own copies; shelf_apps: the family shelf's (the node lists only what exists, F4-4).
  const pages=[...(cfg.apps||[]).map((slug)=>swAppUrl(uid,slug)),...(cfg.shelf_apps||[]).map((slug)=>swAppUrl('shared',slug))];
  for(const url of pages){ try{ await d.fetchText(url); }catch(err){ status.error=String(err&&err.message||err); } }   // a missing app page is not a reason to skip the corpus; the error is kept
  if(cfg.bible_prefetch===false) return status.bible='off';
  const st=await ctx.ask({kind:SW_BIBLE_STATUS_KIND},SW_BIBLE_STATUS_KIND);
  if(st&&st.done) return status.bible='done';
  const counts=Array.isArray(cfg.bible)?cfg.bible:[];
  if(!counts.some((n)=>n>0)) return status.bible='no-corpus';
  let bytes=0;
  const got=new Set(st&&Array.isArray(st.have)?st.have:[]);   // an older worker sends no list: every chapter is asked (its cache answers the ones it holds)
  const missing=(list)=>list.filter(([b,c])=>!got.has(b+':'+c)&&got.add(b+':'+c));
  const first=missing(swFirstChapters(counts,Number(ctx.recall(SW_BIBLE_BOOK_KEY)),d.now?d.now():Date.now())), rest=[];
  for(let b=1;b<=counts.length;b++) for(let c=1;c<=counts[b-1];c++) rest.push([b,c]);
  const fetchOne=async(b,c)=>{
    try{ bytes+=await d.fetchBytes(swBibleUrl(b,c)); }
    catch(err){ status.error=String(err&&err.message||err); return status.bible='failed'; }
    if(bytes>cfg.bible_cap_bytes){ status.error='圣经预取已达字节上限 · Bible prefetch stopped at the byte cap'; return status.bible='capped'; }
    return '';
  };
  const run=async(list)=>{
    for(let i=0;i<list.length;i+=SW_BATCH){
      if(i) await swSleep(d,SW_GAP_MS);
      await swQuiet(d);
      for(const [b,c] of list.slice(i,i+SW_BATCH)){ const stop=await fetchOne(b,c); if(stop) return stop; }
    }
    return '';
  };
  let stop=await run(first); if(stop) return stop;
  const metered=()=>!!(d.metered&&d.metered());
  const todo=missing(rest);
  if(todo.length){
    if(metered()) return status.bible='partial';
    if(d.idle) await d.idle();
    if(metered()) return status.bible='partial';
    stop=await run(todo); if(stop) return stop;
  }
  const w=ctx.worker(); if(w) w.postMessage({kind:SW_BIBLE_DONE_KIND,bytes,chapters:counts.reduce((a,n)=>a+n,0)});   // the worker checks it holds them all
  return status.bible='done';
}
// Sign-out: drop every stored app page from the offline bundle, so an unshared app (ADR 0037) cannot
// be read from this device's cache by whoever signs in next. The shell's own pages stay. cachesApi =
// window.caches or a fake; resolves with the number of entries removed.
async function swForgetAppPages(cachesApi){
  if(!cachesApi) return 0;
  let n=0;
  for(const name of (await cachesApi.keys()).filter((k)=>k.startsWith('pa-'))){
    const c=await cachesApi.open(name);
    for(const req of await c.keys()){ if(new URL(req.url).pathname.startsWith('/app/')){ await c.delete(req); n++; } }
  }
  return n;
}
// Entering the signed-out state (sign-out, or a boot whose session is gone): forget this device's
// stored app pages and end the app cookie's session, so the next account on this browser can read
// neither (ADR 0037). Both steps run; a failure of either reaches the caller.
async function swSignedOut(cachesApi,post){
  const [a,b]=await Promise.allSettled([swForgetAppPages(cachesApi),post('/app/-/signout')]);
  const bad=[a,b].find((r)=>r.status==='rejected'); if(bad) throw bad.reason;
}
// A newer worker script found at this load is let through BEFORE the build hand-off, so the NEW worker adopts
// the build (an older one would delete every pa-* cache but the new build's, and the chapters an older worker kept
// there with it). Each wait is capped at SW_REPLY_MS; a worker that does not move by then is left as it is.
function swWorkerState(d,w,states){
  return new Promise((resolve)=>{
    if(!w||!w.addEventListener||states.includes(w.state)) return resolve();
    const t=d.setTimeout(done,SW_REPLY_MS);
    function done(){ d.clearTimeout(t); w.removeEventListener('statechange',on); resolve(); }
    function on(){ if(states.includes(w.state)) done(); }
    w.addEventListener('statechange',on);
  });
}
async function swLetNewWorkerIn(d,reg){
  // Asked now: WebKit looks for a new script by itself only after the page loaded (iPad Simulator 2026-12-13: /sw.js
  // fetched 2 s after the shell, after the hand-off), so an older worker took the build and dropped the chapters.
  // → true only when no newer worker is on its way: none was found, or the one found is now active. Otherwise
  // (the script still loading or installing past SW_REPLY_MS, it failed to load or install, or it did not
  // activate) false: the hand-off waits for a later boot, as the worker that would take it may be the old one,
  // which deletes the chapters with its cache (gpt-review r1, r2).
  if(reg.update){ let t, late=false;
    try{ await Promise.race([reg.update(),new Promise((r)=>{ t=d.setTimeout(()=>{ late=true; r(); },SW_REPLY_MS); })]); }
    catch(_){ return false; /* offline, or the new script failed to load: the installed worker stands and serves as before; no hand-off this boot */ }
    finally{ d.clearTimeout(t); }
    if(late&&!reg.installing&&!reg.waiting) return false; }
  const next=reg.installing||reg.waiting;
  if(reg.installing) await swWorkerState(d,reg.installing,['installed','activated','redundant']);
  if(reg.installing) return false;
  const w=reg.waiting;
  if(w){ w.postMessage({kind:SW_SKIP_KIND}); await swWorkerState(d,w,['activated','redundant']); }
  return !next||next.state==='activated';
}
function makeSwClient(d){
  let route=SW_ROUTE_SRC, reg=null;
  const status={worker:'',bundle:'',probe:'',bible:'',error:''};
  const waiters=new Map();   // worker reply kind → resolve
  const worker=()=>reg&&reg.active||null;
  const onWorkerMessage=(m)=>{
    if(!m||!m.kind) return;
    if(m.kind===SW_BUNDLE_KIND){ status.bundle=m.ok?'ok':'failed'; if(!m.ok) status.error=m.error||'bundle failed'; else if(m.moveError) status.error='bible move: '+m.moveError; }
    const w=waiters.get(m.kind); if(w){ waiters.delete(m.kind); w(m); }
  };
  // A question to the worker; null when there is none or it does not answer in time (never assumed).
  const ask=(m,kind)=>new Promise((resolve)=>{
    const w=worker(); if(!w) return resolve(null);
    const t=d.setTimeout(()=>{ if(waiters.get(kind)===done){ waiters.delete(kind); resolve(null); } },SW_REPLY_MS);
    const done=(r)=>{ d.clearTimeout(t); resolve(r); };
    waiters.set(kind,done); w.postMessage(m);
  });
  const probe=async()=>{ route=await swProbe(d); status.probe=route; return route; };
  // Registration, then the hand-off: the build this page loaded with names the cache. A waiting
  // (newer) worker script is let through here — after the page's own update, never on its own.
  // The prefetch asks the worker what it holds only after the hand-off: a worker still being replaced, or one still
  // moving chapters, would answer for the wrong cache.
  let handOff=null, late=null;   // late: a deferred hand-off's outcome (true: the prefetch may run)
  const start=()=>handOff||(handOff=startNow());
  function retryHandOff(build,n,done){
    d.setTimeout(async()=>{
      // done(true): the new worker confirmed the build, or the tries ended with no newer worker on its way (a slow update
      // check, not an update): the worker in place is the right one. A silent or refusing worker is not a confirmation.
      const none=()=>!(reg&&(reg.installing||reg.waiting));
      try{ if(await swLetNewWorkerIn(d,reg)){ const r=await ask({kind:SW_BUNDLE_KIND,build},SW_BUNDLE_KIND); done(!!(r&&r.ok)); } else if(n<SW_RETRIES) retryHandOff(build,n+1,done); else done(none()); }
      catch(err){ status.error=String(err&&err.message||err); done(none()); }   // shown on the state line (R5); the next boot tries again
    },SW_RETRY_MS);
  }
  async function startNow(){
    if(!d.sw){ status.worker='unsupported'; return status.worker; }
    try{
      reg=await d.sw.register(SW_URL,{scope:'/'});
      d.sw.addEventListener('message',(e)=>onWorkerMessage(e.data));
      reg=await d.sw.ready;
      status.worker='ready';
      const handOff=await swLetNewWorkerIn(d,reg);
      const build=swBuildOf(d.loaded());
      if(!build){ status.bundle='no-build'; return status.worker; }
      if(handOff) await ask({kind:SW_BUNDLE_KIND,build},SW_BUNDLE_KIND); else { status.bundle='deferred'; late=new Promise((res)=>retryHandOff(build,1,res)); }
      if(d.sw.controller) await probe(); else d.sw.addEventListener('controllerchange',()=>{ probe(); });
    }catch(err){ status.worker='failed'; status.error=String(err&&err.message||err); }   // kept for the state line (session 2); the page works as before without a worker
    return status.worker;
  }
  // Per-device memory for a boot with no node: the last sign-in and app list (JSON, localStorage).
  const remember=(k,v)=>{ try{ d.storage&&d.storage.setItem(k,JSON.stringify(v)); }catch(_){ /* private mode or full: the next online boot remembers again */ } };
  const recall=(k)=>{ try{ return d.storage?JSON.parse(d.storage.getItem(k)||'null'):null; }catch(_){ return null; /* an unreadable entry reads as nothing remembered */ } };
  return { start, frameLoad:(uid,slug)=>swFrameLoad(d,route,uid,slug,status.probe), prefetch:async(uid)=>{ if(handOff) await handOff;
      // A deferred hand-off: the old worker still answers, for the old build's cache. The prefetch waits for the new
      // worker; if it never comes this session, nothing is fetched and the next boot tries (nightly review 2026-12-14).
      if(late&&!(await late)) return status.bible='deferred';
      return swPrefetch(d,{status,ask,worker,recall},uid); },
    noteBook:(b)=>{ if(Number.isInteger(b)&&b>0) remember(SW_BIBLE_BOOK_KEY,b); },
    keepBiblePlace:(uid,p)=>{ if(typeof uid!=='string'||!uid||!swPlaceOk(p)) return false; remember(SW_BIBLE_PLACE_KEY,{uid,book:p.book,chapter:p.chapter,at:p.at}); return true; },
    biblePlace:(uid)=>{ const v=recall(SW_BIBLE_PLACE_KEY); return uid&&swPlaceOk(v)&&v.uid===uid?{book:v.book,chapter:v.chapter,at:v.at}:null; },   // another account, or none: nothing
    remember, recall, route:()=>route, status:()=>({...status}) };
}
const PASW=makeSwClient({
  sw:('serviceWorker' in navigator)?navigator.serviceWorker:null,
  loaded:()=>{ const vl=$('#ver-lbl'); return vl?vl.textContent.trim():''; },   // the same footer line PAUpdate reads (web/update.js)
  frame:()=>$('#fr'),
  cachedShell:()=>!!document.querySelector(SW_CACHED_SEL),
  // Switch off: never (the probe's route, as before). On: only with a worker in control, which can answer from the device,
  // and only offline or for the early open (web/boot-first.js), when nobody knows yet whether the node answers. With the
  // shell race on (P1) the shell already knows: a cached shell takes srcdoc above (cachedShell), a shell from the node keeps
  // the probe's route. srcdoc downloads the whole page before it shows: on the slow link (plan case b) the early srcdoc open
  // painted the Journal at 6.6 s against 4.1 s on the src route (measured, WebKit on the test machine, 3 runs).
  preferDoc:(probe)=>PACacheFirst.bootFirst()&&!!(navigator.serviceWorker&&navigator.serviceWorker.controller)&&(PAOffline.offline()||(!probe&&PABootFirst.opening()&&!PACacheFirst.raceOn())),
  loadDoc:(fr,html)=>appFrameLoadDoc(fr,html),   // web/app-frame.js: the page goes in a fresh frame, so it leaves no Back entry
  loadSrc:(fr,url)=>appFrameLoadSrc(fr,url),     // the same for the src route: #fr may be a frame the browser already navigated
  fetchText:async(u)=>{ const r=await PACacheFirst.read(fetch,u,{credentials:'same-origin'});   // the Path=/app/ cookie: an unshared app page is its author's only (ADR 0037)
  if(!/^text\/html/.test(r.headers.get('content-type')||'')) throw new Error('HTTP '+r.status); return r.text(); },
  fetchJson:async(u)=>{ const r=await api(u); if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); },
  fetchBytes:async(u)=>{ const r=await api(u); if(!r.ok) throw new Error('HTTP '+r.status);
    const kept=r.headers.get(SW_NOT_STORED_HEADER); if(kept) throw new Error('本机存储已满，圣经未能保存 · This device did not keep the chapter ('+kept+')');
    return (await r.arrayBuffer()).byteLength; },
  probeFrame:(u)=>{ const f=document.createElement('iframe'); f.setAttribute('sandbox','allow-scripts'); f.style.display='none'; f.src=u; document.body.appendChild(f); return f; },
  onMessage:(fn)=>{ const h=(e)=>fn(e.data,e.source); window.addEventListener('message',h); return ()=>window.removeEventListener('message',h); },
  storage:(()=>{ try{ return window.localStorage; }catch(_){ return null; /* storage blocked: nothing remembered, nothing breaks */ } })(),
  setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:(t)=>clearTimeout(t),
  // F3-15: the bulk corpus pass waits for an idle page and skips a metered link (Save-Data / cellular / 2g).
  metered:()=>{ const c=navigator.connection; return !!(c&&(c.saveData||c.type==='cellular'||/2g/.test(c.effectiveType||''))); },
  idle:()=>new Promise((res)=>{ if(typeof requestIdleCallback==='function') requestIdleCallback(()=>res(),{timeout:SW_IDLE_MS}); else setTimeout(res,SW_IDLE_MS); }),
  sleep:(ms)=>new Promise((res)=>setTimeout(res,ms)), now:()=>Date.now(), lastInput:()=>swLastInput,
});
// The reader's last input: the shell's own (capture: every control), and each app page's (PABusy posts SW_INPUT_KIND;
// an app's events never reach this window). Read by the chapter prefetch only.
let swLastInput=0;
for(const t of ['pointerdown','touchstart','wheel','keydown','scroll']) window.addEventListener(t,()=>{ swLastInput=Date.now(); },{capture:true,passive:true});
window.addEventListener('message',(e)=>{ const fr=$('#fr'); if(e.data&&e.data.kind===SW_INPUT_KIND&&fr&&e.source===fr.contentWindow) swLastInput=Date.now(); });   // the app in front only
/* ══ PA_SW_CLIENT_END ══ */
