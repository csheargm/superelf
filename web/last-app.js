/* ══ PA_LAST_APP_BEGIN — web/last-app.js, inlined into the shell at its marker (lib/shellhtml.mjs
   SHELL_PARTS). test/last-app.test.mjs runs makeLastApp against fakes. ══ */
// OPEN LAST APP ON LAUNCH · 启动时打开上次的应用 (owner 2026-12-09, Phase 1).
// A ⚙ Settings tick, default OFF, kept PER DEVICE in localStorage: a phone that lives in the Journal
// and a laptop that lives at Home are different habits, so the account does not carry it.
// When on, every app the shell opens is remembered, and the next launch opens it instead of Home.
// Home is the answer whenever the remembered app cannot be trusted to come up:
//   · it is gone from the app list (deleted, unshared) — nothing is opened;
//   · it was opened but its page never spoke within LAST_APP_SPEAK_MS (every app page speaks first
//     thing: PALeave's {pa:'here'}, web/app-frame.js) — the shell goes Home and forgets it, so a
//     broken app costs one slow launch, not every launch.
// Home in ⋯ is untouched: it goes Home now, and the remembered app opens again on the next launch.
const LAST_APP_ON_KEY='pa_lastapp_on';   // '1' = on; absent = off (the default)
const LAST_APP_KEY='pa_last_app';        // {u,s,t}: uid, slug, title of the last app opened
// NO CRASH LOOP（不再反复崩溃, owner iPad video 2026-12-14: the Journal took Safari's page down, Safari reloaded it, the
// shell opened the Journal again, and it went down again: "A problem repeatedly occurred"). While an app is open in a
// page on screen, LAST_APP_RUN_KEY is '1'; a page that is hidden or left clears it. A launch that still finds it means
// the page DIED inside that app: this one launch stays Home and says why. The app stays remembered for the next launch.
const LAST_APP_RUN_KEY='pa_last_app_run';
const LAST_APP_DIED_TXT='上次打开的应用意外关闭，这次先回到主页 · The last app closed unexpectedly, so this launch stays Home';
const LAST_APP_NOTICE_MS=5000;   // guessed: a two-language line read once
const LAST_APP_SPEAK_MS=15000;   // guessed, not measured: an app page that loads at all says {pa:'here'} within a second or two, offline included
function makeLastApp(d){
  // d: get/set/remove(key) (localStorage, may throw in private mode), apps() → the app list,
  //    open(u,s,t), home(), spoke(s) → did the page in #fr for slug s speak, setTimeout(fn,ms).
  const read=(k)=>{ try{ return d.get(k); }catch(_){ return null; /* private mode: reads as off, the default */ } };
  const write=(k,v)=>{ try{ if(v==null) d.remove(k); else d.set(k,v); return true; }catch(_){ return false; } };
  const isOn=()=>read(LAST_APP_ON_KEY)==='1';
  // → false when the device refused to store it, so Settings can say so (R5).
  function setOn(v){ return v?write(LAST_APP_ON_KEY,'1'):(write(LAST_APP_ON_KEY,null)&&write(LAST_APP_KEY,null)&&write(LAST_APP_RUN_KEY,null)); }
  let opens=0;   // app opens seen this session (restore's watchdog tells its own open from a later one)
  function remember(u,s,t){ opens++; if(isOn()&&u&&s){ write(LAST_APP_KEY,JSON.stringify({u,s,t:t||s})); write(LAST_APP_RUN_KEY,'1'); } }
  // The page left the screen (hidden, closed, reloaded on purpose) → false; back on screen with an app open → true.
  function running(v){ write(LAST_APP_RUN_KEY,v&&isOn()?'1':null); }
  function last(){ let a=null; try{ a=JSON.parse(read(LAST_APP_KEY)||'null'); }catch(_){ a=null; /* a damaged entry is no entry */ } return a&&a.u&&a.s?a:null; }
  // At launch, once the app list is loaded. → true when an app was opened.
  function restore(){
    if(!isOn()) return false;
    const died=read(LAST_APP_RUN_KEY)==='1'; write(LAST_APP_RUN_KEY,null);
    const a=last(); if(!a) return false;
    const list=d.apps()||[];
    if(!list.some(x=>x&&x.uid===a.u&&x.name===a.s)){ write(LAST_APP_KEY,null); return false; }   // gone: Home stays
    if(died){ if(d.notice) d.notice(LAST_APP_DIED_TXT); return false; }   // NO CRASH LOOP: Home this once
    try{ d.open(a.u,a.s,a.t); }catch(_){ write(LAST_APP_KEY,null); d.home(); return false; }   // could not even start: Home
    // Every open passes remember(), so a later open (the user reopened it by hand) moves `opens` on: that frame is
    // not ours to close. Counted, not compared by frame: a srcdoc load swaps the iframe itself (GPT review r2).
    const mine=opens;
    d.setTimeout(()=>{ if(opens===mine&&!d.spoke(a.s)){ write(LAST_APP_KEY,null); d.home(); } },LAST_APP_SPEAK_MS);
    return true;
  }
  return {isOn,setOn,remember,restore,last,running};
}
const PALastApp=makeLastApp({
  get:(k)=>localStorage.getItem(k), set:(k,v)=>localStorage.setItem(k,v), remove:(k)=>localStorage.removeItem(k),
  apps:()=>PASW.recall(SW_APPS_KEY),   // loadApps keeps the latest list there, online or not (web/sw-client.js)
  open:(u,s,t)=>openApp(u,s,t), home:()=>goHome(),
  // Spoke, or the user already moved on (another app, or Home): either way not ours to undo.
  spoke:(s)=>frameSlug()!==s||appFrameRec($('#fr')).spoke,
  setTimeout:(fn,ms)=>setTimeout(fn,ms),
  notice:(m)=>{ const t=document.getElementById('fsToast'); if(!t) return; t.textContent=m; t.classList.add('on'); setTimeout(()=>t.classList.remove('on'),LAST_APP_NOTICE_MS); },   // the shell's toast line (as PALangSwitch's)
});
// A page that dies fires neither of these; that is what restore() reads (NO CRASH LOOP).
addEventListener('pagehide',()=>PALastApp.running(false));
document.addEventListener('visibilitychange',()=>PALastApp.running(document.visibilityState==='visible'&&!!frameSlug()));
/* ══ PA_LAST_APP_END ══ */
