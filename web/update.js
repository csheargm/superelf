/* ══ PA_UPDATE_BEGIN ══ */
// PAUpdate — the shell keeps itself on the newest build（客户端自动更新, docs/adr/0026, docs/adr/0068).
// An iPad runs this page as a home-screen app that stays alive for days. The page remembers the version it loaded with
// (the footer line, the ONE place the server writes it) and asks /api/build at launch (the boot check, web/index.html),
// each time it becomes visible, and at the poll interval of the node's config while visible (the poll; PACacheFirst.pollMs).
// THE RULE (ADR 0068, scar 2026-12-19: the owner tested a handwriting fix on the iPad while the old ink code still ran):
//  · a page that is IN USE is never reloaded by itself;
//  · it reloads by itself only at launch or on a return to the page, when the answer is in hand, no press, touch or key
//    came since, nothing is unsaved or in flight, and it has not already done so for this build in this tab
//    (autoReloadWhy below). The place comes back the way every launch brings it back (last app, chapter, Journal page);
//  · every other newer build lights the ↺ and shows the "Update ready" line; a tap reloads.
// Unsaved / in flight = the open app answers {kind:'pa-busy'} with busy:true or not within BUSY_REPLY_MS (fail closed,
// web/busy.inline.html), a leaving app still held for its last save, the open app's save in flight or failed (web/app-frame.js,
// the broker's record of every app data write), or the shell's composer with a
// draft, a turn or a queue drain in flight. Offline or the node unreachable: the read fails, nothing reloads.
const UPDATE_POLL_MS=15*60*1000;   // the poll when the node sets none (0) or before its config is known (a first boot)
const UPDATE_POLL_FLOOR_MS=1000;   // == lib/offline.mjs UPDATE_POLL_MIN_MS (test pins): never a tight loop
const BUSY_REPLY_MS=500;
const BUSY_QUERY={kind:'pa-busy?'};
const UPDATE_READY_TXT='有新版本 · Update ready — 点按刷新 · tap to reload';
const REOPEN_KEY='pa_reopen';   // sessionStorage: the app open when PAUpdate reloaded, reopened after boot
const AUTO_RELOADED_KEY='pa_auto_reloaded';   // sessionStorage: the build this tab last reloaded itself to (one per build)
const RELOAD_RETRY_MS=1000;     // a tap on ↺/the bar under a queue drain: asked again this often until the drain ends
// The whole /api/build read, answer AND body, ends by this (ADR 0060): a node that sends the headers and then stalls
// no longer leaves `checking` set, which stopped every later check. 20 s GUESSED: the answer is a few dozen bytes;
// above the 10 s header read limit (web/cache-first.js, a test pins the order), so that limit reports first.
const UPDATE_CHECK_MS=20*1000;
// F1 (B1 2026-12-19: the old page stayed usable 5 to 7 s while the reload waited on a slow shell; a pen wrote into it and
// was then reloaded under). The defaults when the node's config sets 0 or is not known yet: lib/offline.mjs explains both.
const UPDATE_READY_MS=5000, UPDATE_COMMIT_MS=3000;
const UPD_COVER_ID='updCover', UPD_COVER_TXT='更新中… · Updating…';
// THE RULE, pure. → 'reload', or the first thing that stops a reload by itself: 'off' (the switch off, PACacheFirst.autoUpdate) |
// 'unread' (no build in hand: offline, unreachable, the limit) | 'same' | 'prompt' (this load followed an update reload) |
// 'moment' (not at launch or a return to the page, or hidden since) | 'input' (a press, touch or key since) |
// 'busy' (unsaved or in flight) | 'done' (this tab already reloaded itself to this build, or cannot remember that).
// run() adds 'slow': the node's new shell was not in hand within the limit (F1), so the page stays and shows the line.
// s: {on, build, running, prompt, moment, input, busy, reloadedTo: string|null, false when it cannot be kept}.
function autoReloadWhy(s){
  if(!s.on) return 'off';
  if(typeof s.build!=='string'||!s.build) return 'unread';
  if(String(s.running||'').endsWith(s.build)) return 'same';
  if(s.prompt) return 'prompt';
  if(!s.moment) return 'moment';
  if(s.input) return 'input';
  if(s.busy) return 'busy';
  if(s.reloadedTo===false||s.reloadedTo===s.build) return 'done';
  return 'reload';
}
// deps: loaded() → the version this page loaded with; fetchJson(path,signal) → parsed JSON or throws (signal cuts it);
// frameWin() → the open app's window or null; heldPages() → a leaving app is still saving, or the open app's save is in flight or failed;
// shellBusy() → the shell composer holds a draft or a turn is in flight; onReply(fn) → unsubscribe,
// fn gets that window's messages; reload({auto}) → false when refused; markReady(); setTimeout/clearTimeout;
// auto() → the switch (PACacheFirst.autoUpdate); reloadedTo() / markReloaded(v) → the one-per-build mark (markReloaded → true when kept);
// node(v) → Settings' line: the node's build, null when it could not be read; prepare(build) → true once the new shell is in hand.
function makeUpdate(d){
  let checking=null, ready=false, last='', told;
  // told: what the check in flight has already said about the node's build (undefined: nothing yet). A check refused as
  // 'busy-checking' says it again: Settings, opened while that check waits on prepare, had put its "reading" line back.
  const tell=(v)=>{ told=v; d.node(v); };
  // Resolves true when a held (leaving) page is still saving, when the open app says busy, when it
  // does not answer in time, or when there is no way to ask; false only on an explicit {busy:false}.
  // No open app and nothing held → nothing to lose → false.
  const appBusy=()=>new Promise((resolve)=>{
    if(d.heldPages()) return resolve(true);
    const w=d.frameWin(); if(!w) return resolve(false);
    let done=false, off=()=>{};
    const settle=(v)=>{ if(done) return; done=true; d.clearTimeout(t); off(); resolve(v); };
    const t=d.setTimeout(()=>settle(true),BUSY_REPLY_MS);
    const ask=(frame)=>{ try{ frame.postMessage(BUSY_QUERY,'*'); }catch(_){ settle(true); } };
    // A cached launch can replace the initial blank frame after the first
    // query. Ask the incoming page once, within the original deadline.
    let retried=false;
    off=d.onReply((m)=>{
      if(m?.kind==='pa-busy') settle(!!m.busy);
      else if(m?.pa==='here'&&!retried){ retried=true; ask(d.frameWin()); }
    });
    ask(w);
  });
  // → 'same' | 'reloaded' | 'ready' | 'unknown' | 'error' | 'busy-checking'.
  // o.prompt: never reload (web/cache-first.js afterReload). o.moment() → {moment, input}: this check belongs to a launch
  // or a return to the page; without it (the poll, Settings) a newer build only ever shows the line.
  // A launch or return check that finds another in flight waits for it and asks again (its moment must not be lost).
  async function check(o){
    o=o||{};
    while(checking){ if(!o.moment){ if(told!==undefined) d.node(told); return 'busy-checking'; } await checking; }
    let done=null; told=undefined; checking=new Promise((r)=>{ done=r; });
    try{ return await run(o); } finally{ checking=null; done(); }
  }
  async function run(o){
    const ac=new AbortController(), stop=d.setTimeout(()=>ac.abort(),UPDATE_CHECK_MS);
    let j; try{ j=await d.fetchJson('/api/build',ac.signal); }catch(_){ last='unread'; tell(null); return 'error'; /* offline, the node restarting or the limit: nothing reloads; the next check asks again */ }
    finally{ d.clearTimeout(stop); }
    if(!j||typeof j.version!=='string'||!j.version){ last='unread'; tell(null); return 'unknown'; }
    tell(j.version);
    if(d.loaded().endsWith(j.version)){ last='same'; return 'same'; }
    // Read at each call: the moment and the input are read AGAIN after the app answered (a tap during the wait counts).
    const why=(busy)=>{ const m=o.moment?o.moment():{}; return autoReloadWhy({on:d.auto(),build:j.version,running:d.loaded(),prompt:!!o.prompt,moment:!!m.moment,input:!!m.input,busy,reloadedTo:d.reloadedTo()}); };
    last=why(false);
    // shellBusy is read AGAIN after the app answered: a draft typed during the BUSY_REPLY_MS wait counts too.
    if(last==='reload') last=why(d.shellBusy()||await appBusy()||d.shellBusy());
    // F1: the new shell in hand BEFORE leaving, or no reload. j.build, not j.version: the worker compares it with the
    // shell's x-pa-build header, which carries the build id alone (web.mjs buildHeader); '' or none: no build check.
    if(last==='reload'&&!await d.prepare(typeof j.build==='string'?j.build:'')) last='slow';
    // THE LAST CHECK, after the shell is in hand: moment, input and busy again. Nothing waits from here to the reload,
    // which covers the page in the same task (updAutoReload): no input reaches the old page after this check.
    if(last==='reload') last=why(d.shellBusy()||await appBusy()||d.shellBusy());
    if(last==='reload'){ if(d.markReloaded(j.version)&&d.reload({auto:true})!==false) return 'reloaded'; last='done'; }   // the mark is written only right before the reload; false: refused (a drain began), the line
    ready=true; d.markReady(); return 'ready';
  }
  return { check, isReady:()=>ready, last:()=>last };
}
// Which app is open, from the frame's URL (the same parse as frameSlug, with the owner too).
const frameApp=()=>{ const m=frameRef().match(/\/app\/([^/]+)\/([^/]+)(?:\/|$)/); return m?{u:decodeURIComponent(m[1]),s:decodeURIComponent(m[2]),t:$('#ftitle').textContent}:null; };
// Reload the way ↺ does (spinner carried across), remembering the open app so boot reopens it.
// Once an update was deferred, ↺ and the bar call this directly — past check()'s shellBusy — so the
// one thing that must never be reloaded under, a queue drain (web/offline-sync.js), is refused here
// too: the tap is kept and tried again until the drain ends. → true when the page reloads.
function updateReload(){
  if(typeof PASync!=='undefined'&&PASync.inFlight()){ setTimeout(updateReload,RELOAD_RETRY_MS); return false; }
  try{ sessionStorage.setItem('pa_refreshing','1'); const a=frameApp(); if(a) sessionStorage.setItem(REOPEN_KEY,JSON.stringify(a)); }catch(_){ /* private mode: a plain reload, the user reopens the app */ }
  // The timed shell race (web/cache-first.js, ADR 0060): the worker is told first that this load waits for the node,
  // or a slow link would answer the old shell from the cache again and reload for ever. Switch off: at once, as before.
  if(!PACacheFirst.raceOn()){ location.reload(); return true; }
  PACacheFirst.beforeReload().then(()=>location.reload(),()=>location.reload()); return true;
}
// The reload by itself (F1), in the task of the last check: the page is covered at once (the app frame too; the cover
// takes focus, so keys reach neither the shell nor the frame: test/stale-build-e2e.test.mjs l), then reloaded; the
// worker answers from the shell it made ready. Not replaced within the commit limit: the navigation is stopped, the
// cover goes and the line shows: never a usable old page that reloads later.
function updAutoReload(){
  if(typeof PASync!=='undefined'&&PASync.inFlight()) return false;   // never kept for later under a drain (updateReload would retry blind)
  try{ sessionStorage.setItem('pa_refreshing','1'); const a=frameApp(); if(a) sessionStorage.setItem(REOPEN_KEY,JSON.stringify(a)); }catch(_){ /* private mode: a plain reload, the user reopens the app */ }
  PACacheFirst.markFresh(); updCover(true);
  setTimeout(()=>{ try{ window.stop(); }catch(_){ /* no stop: the cover still goes, the line shows */ }
    updCover(false); PACacheFirst.afterReload(); try{ sessionStorage.removeItem('pa_refreshing'); sessionStorage.removeItem(REOPEN_KEY); }catch(_){ /* nothing kept */ }
    updMarkReady(); },PACacheFirst.commitMs()||UPDATE_COMMIT_MS);
  location.reload(); return true;
}
// One full-page cover above everything, the app frame included; it takes every press and touch (pointer-events) and keys.
function updCover(on){
  let c=document.getElementById(UPD_COVER_ID); if(!on){ if(c) c.remove(); return; }
  if(!c){ c=document.createElement('div'); c.id=UPD_COVER_ID; c.setAttribute('role','status'); c.textContent=UPD_COVER_TXT;
    c.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);color:#fff;font:600 18px system-ui,-apple-system,"PingFang SC",sans-serif;pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none';
    c.tabIndex=-1; document.body.appendChild(c); }
  const a=document.activeElement; if(a&&a!==document.body&&typeof a.blur==='function') a.blur();
  // WebKit (K1, tried on the test machine): blurring the frame element leaves keys going to the box focused inside it,
  // and inert on the frame does not help; focusing the cover takes them from the frame in Chromium and WebKit alike.
  c.focus({preventScroll:true});
}
window.addEventListener('keydown',(e)=>{ if(document.getElementById(UPD_COVER_ID)){ e.preventDefault(); e.stopImmediatePropagation(); } },true);
// After boot: the app that was open when the page reloaded itself.
function reopenAfterUpdate(){
  let a=null; try{ a=JSON.parse(sessionStorage.getItem(REOPEN_KEY)||'null'); sessionStorage.removeItem(REOPEN_KEY); }catch(_){ a=null; /* nothing remembered */ }
  if(a&&a.u&&a.s) openApp(a.u,a.s,a.t);
}
// After boot (signed in): the app a direct link asked for. web.mjs sends a signed-out /app/<uid>/<slug>/
// page load here as #open=<uid>/<slug> (lib/app-page-access.mjs signInRedirect, F2-11). The hash is
// read once and cleared, so a reload or Home does not reopen it.
const OPEN_LINK_RE=/^#open=([\w.-]{1,80})\/([a-z0-9][a-z0-9-]{0,39})$/;   // a user id, then an app slug (lib/webutil.mjs slugOk)
function openFromLink(){
  const note=/^#open=([\w.-]{1,80})\/(notes|bible)\/([\w.:-]{1,1000})$/.exec(location.hash||'');
  const m=note||OPEN_LINK_RE.exec(location.hash||''); if(!m) return false;
  try{ history.replaceState(null,'',location.pathname+location.search); }catch(_){ /* no history API: the hash stays, and reopens the same app once more */ }
  appHistReplaceNext=true;   // a link's app: Back leaves for the page before (web/app-frame.js)
  if(note) return m[1]===UID&&openNoteTarget(m[2],m[3]);
  openApp(m[1],m[2],m[2]); return true;
}
// The launch or return moment (ADR 0068): from the load, and from each return to the page, until it is hidden again.
// A press, touch or key on the shell, or in the app in front (PABusy posts SW_INPUT_KIND, web/busy.inline.html), is
// input: the page is in use and is not reloaded by itself. A post without `hard` (an app page from before ADR 0068)
// counts as input: it cannot tell a scroll from a tap (fail closed).
let updMomentId=1, updInput=false;
const updMoment=(id)=>()=>({moment:id===updMomentId&&document.visibilityState==='visible',input:updInput});
const updLaunch=updMoment(updMomentId);   // the boot check's moment (web/index.html)
for(const t of ['pointerdown','touchstart','keydown']) window.addEventListener(t,()=>{ updInput=true; },{capture:true,passive:true});
window.addEventListener('message',(e)=>{ const fr=$('#fr'); if(e.data&&e.data.kind===SW_INPUT_KIND&&e.data.hard!==false&&fr&&e.source===fr.contentWindow) updInput=true; });   // SW_INPUT_KIND: web/sw-client.js, same script, read at run time
// Settings: the node's build under the running one (#ver-lbl), from the last answer; asked again on each open of Settings.
const UPD_NODE_TXT='节点上的版本 · On the node: ', UPD_NODE_NEWER=' · 尚未运行 · not running yet', UPD_NODE_SAME=' · 正在运行 · running';
const UPD_NODE_ASKING='正在读取节点的版本… · Reading the node\'s build…', UPD_NODE_UNREAD='读不到节点的版本 · Cannot read the node\'s build';
const loadedVersion=()=>{ const vl=$('#ver-lbl'); return vl?vl.textContent.trim():''; };   // '<app name> · <appVersion()>' (web/settings-dialog.html); the version is its tail
function showNodeBuild(v){
  const el=$('#ver-node'); if(!el) return;
  el.textContent=v===undefined?UPD_NODE_ASKING:v===null?UPD_NODE_UNREAD:UPD_NODE_TXT+v+(loadedVersion().endsWith(v)?UPD_NODE_SAME:UPD_NODE_NEWER); el.hidden=false;
}
function updMarkReady(){ $('#reload').classList.add('upd'); $('#reload').onclick=updateReload; const b=$('#updBar'); b.textContent=UPDATE_READY_TXT; b.classList.add('on'); b.onclick=updateReload; }   // the lit ↺ reloads the way the bar does: the open app is kept
const PAUpdate=makeUpdate({
  loaded:loadedVersion,
  fetchJson:async(p,signal)=>{ const r=await PACacheFirst.read(fetch,p,{cache:'no-store',signal}); if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); },   // signal: the whole-call limit, body too
  frameWin:()=>{ const u=frameRef(); return u&&u!=='about:blank'?$('#fr').contentWindow:null; },   // src, or data-app on the srcdoc route (web/sw-client.js)
  heldPages:()=>appFramesHeld.size>0||appFrameUnsaved(),   // web/app-frame.js: a leaving page not yet removed is mid-save; the open app's save of a file in flight or its newest failed
  // The composer with text, or a turn in flight: the status row (add('status') in submitSend) lives only until the reply settles.
  // + a queue drain in flight (web/offline-sync.js), + an open dialog (Settings' boxes hold typed text; a modal sits above the cover).
  // + the composer's chips with no text, a picked file or a 📷 shot still uploading (G7, GPT review of v5.85.2).
  shellBusy:()=>!!($('#box').value.trim()||$('#log').querySelector('.msg.status')||(typeof PASync!=='undefined'&&PASync.inFlight())||document.querySelector('dialog[open]')||attachments.length>0||attachingFiles>0||PAShellCam.busy()),
  onReply:(fn)=>{ const h=(e)=>{ if(e.source===$('#fr').contentWindow) fn(e.data); }; window.addEventListener('message',h); return ()=>window.removeEventListener('message',h); },
  reload:(o)=>o&&o.auto?updAutoReload():updateReload(),
  prepare:(b)=>PACacheFirst.prepare(location.href,PACacheFirst.readyMs()||UPDATE_READY_MS,b),
  markReady:()=>updMarkReady(),
  setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:(t)=>clearTimeout(t),
  auto:()=>PACacheFirst.autoUpdate(),
  reloadedTo:()=>{ try{ return sessionStorage.getItem(AUTO_RELOADED_KEY); }catch(_){ return false; /* blocked: the one reload per build cannot be kept, so none by itself (no loop) */ } },
  markReloaded:(v)=>{ try{ sessionStorage.setItem(AUTO_RELOADED_KEY,v); return sessionStorage.getItem(AUTO_RELOADED_KEY)===v; }catch(_){ return false; /* not kept: the line instead */ } },
  node:showNodeBuild,
});
document.addEventListener('visibilitychange',()=>{ updMomentId++; updInput=false; if(document.visibilityState==='visible') PAUpdate.check({moment:updMoment(updMomentId)}); });   // hidden: the moment ends; shown: a new one
$('#settings').addEventListener('click',()=>{ showNodeBuild(undefined); PAUpdate.check(); });   // beside settings.js's own onclick; never a reload (no moment)
// The poll: its interval read at each tick (PACacheFirst.pollMs, the node's config), and re-armed when a config answer
// changes it (a first launch starts on UPDATE_POLL_MS before the node's config is known). It never reloads (no moment).
let updPollT=null, updPollEvery=0;
function updatePoll(){
  const ms=PACacheFirst.pollMs(), every=ms?Math.max(ms,UPDATE_POLL_FLOOR_MS):UPDATE_POLL_MS;
  if(updPollT&&every===updPollEvery) return;
  clearTimeout(updPollT); updPollEvery=every;
  updPollT=setTimeout(()=>{ updPollT=null; if(document.visibilityState==='visible') PAUpdate.check(); updatePoll(); },every);
}
PACacheFirst.onTake(updatePoll);
updatePoll();
/* ══ PA_UPDATE_END ══ */
