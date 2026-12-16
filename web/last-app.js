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
// page on screen, LAST_APP_RUN_KEY names that page; a page that is hidden or left clears its own mark. A launch that
// still finds a mark means the page DIED inside that app: this one launch stays Home and says why. The app stays
// remembered for the next launch.
// ANOTHER TAB IS NOT A CRASH（另一个标签页不是崩溃, nightly review 2026-12-14): localStorage is shared, so a second
// window opened beside one with an app on screen read that window's mark as a crash. Each page holds a Web Lock named
// after its own id for as long as it lives (the browser frees it when the page dies), and the mark carries that id:
// a mark whose page still holds its lock is a live tab, not a crash, and this launch opens the app as usual.
// Known limit: one mark for all tabs, so with apps open in two windows only the newest is watched.
const LAST_APP_RUN_KEY='pa_last_app_run';
const LAST_APP_LOCK='pa_last_app_tab:';   // + the page id
const LAST_APP_ALIVE_MS=1000;   // guessed, not measured: locks.query answers in a few ms; past this the mark reads as a crash (Home once)
const LAST_APP_DIED_TXT='上次打开的应用意外关闭，这次先回到主页 · The last app closed unexpectedly, so this launch stays Home';
const LAST_APP_NOTICE_MS=5000;   // guessed: a two-language line read once
const LAST_APP_SPEAK_MS=15000;   // guessed, not measured: an app page that loads at all says {pa:'here'} within a second or two, offline included
function makeLastApp(d){
  // d: get/set/remove(key) (localStorage, may throw in private mode), apps() → the app list,
  //    open(u,s,t), home(), spoke(s) → did the page in #fr for slug s speak, setTimeout(fn,ms),
  //    tab: this page's id, alive(id) → Promise<bool>: does a page with that id still live (never rejects).
  const read=(k)=>{ try{ return d.get(k); }catch(_){ return null; /* private mode: reads as off, the default */ } };
  const write=(k,v)=>{ try{ if(v==null) d.remove(k); else d.set(k,v); return true; }catch(_){ return false; } };
  const isOn=()=>read(LAST_APP_ON_KEY)==='1';
  // → false when the device refused to store it, so Settings can say so (R5).
  function setOn(v){ return v?write(LAST_APP_ON_KEY,'1'):(write(LAST_APP_ON_KEY,null)&&write(LAST_APP_KEY,null)&&write(LAST_APP_RUN_KEY,null)); }
  let opens=0;   // app opens seen this session (restore's watchdog tells its own open from a later one)
  function remember(u,s,t){ opens++; if(isOn()&&u&&s){ write(LAST_APP_KEY,JSON.stringify({u,s,t:t||s})); write(LAST_APP_RUN_KEY,d.tab); } }
  // The page left the screen (hidden, closed, reloaded on purpose) → false; back on screen with an app open → true.
  // Only this page's own mark is cleared ('1': a mark from before pages had ids): a window going to the back must not
  // take the mark of the window still showing an app.
  function running(v){ if(v&&isOn()) write(LAST_APP_RUN_KEY,d.tab); else { const m=read(LAST_APP_RUN_KEY); if(m===d.tab||m==='1') write(LAST_APP_RUN_KEY,null); } }
  function last(){ let a=null; try{ a=JSON.parse(read(LAST_APP_KEY)||'null'); }catch(_){ a=null; /* a damaged entry is no entry */ } return a&&a.u&&a.s?a:null; }
  // At launch, once the app list is loaded. → Promise<true> when an app was opened.
  async function restore(){
    if(!isOn()) return false;
    const mark=read(LAST_APP_RUN_KEY), seen=opens;
    const died=!!mark&&!(mark!==d.tab&&await d.alive(mark));   // another page that still lives: its mark, not a crash
    if(opens!==seen) return false;   // the user opened an app while the question was out: that app stays
    // Only the mark this launch read: another page may have written its own while alive() was out (CI webkit 2/3, run 49301774282).
    if(died&&read(LAST_APP_RUN_KEY)===mark) write(LAST_APP_RUN_KEY,null);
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
  // The app is gone from the list the node answered after an early open (web/boot-first.js): as restore() does for a gone app.
  const forget=()=>write(LAST_APP_KEY,null);
  return {isOn,setOn,remember,restore,last,running,forget};
}
const LAST_APP_TAB=Date.now().toString(36)+Math.random().toString(36).slice(2,10);
// Held until the page goes away, by any road. No Web Locks (Safari before 15.4): every mark reads as a crash, as before.
// A page holding a lock is not kept in the back/forward cache by some browsers; the shell is one page, so nothing is lost.
if(navigator.locks) navigator.locks.request(LAST_APP_LOCK+LAST_APP_TAB,()=>new Promise(()=>{})).catch(()=>{ /* refused (a blocked context): this page reads as gone to other tabs, the behaviour before this lock */ });
const PALastApp=makeLastApp({
  tab:LAST_APP_TAB,
  alive:(id)=>!navigator.locks?Promise.resolve(false):Promise.race([
    navigator.locks.query().then((q)=>(q.held||[]).some((l)=>l.name===LAST_APP_LOCK+id)),
    new Promise((res)=>setTimeout(()=>res(false),LAST_APP_ALIVE_MS)),
  ]).catch(()=>false),   // false on purpose: an unanswered question reads as a crash, which costs one Home launch and says why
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
