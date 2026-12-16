/* ══ PA_BOOT_FIRST_BEGIN — web/boot-first.js, inlined into the shell at its marker (lib/shellhtml.mjs SHELL_PARTS).
   test/boot-first.test.mjs runs makeBootFirst against fakes. ══ */
// BOOT ORDER（启动顺序）: the last app opens first (ADR 0060, cache-first phase P2). Switch / 开关: P2's in ADR 0060 §4,
// read through PACacheFirst.bootFirst() (the ONE reader of the switches, web/cache-first.js). Off: nothing here runs,
// and the boot opens the last app after every loader, as before.
// On: the last app (web/last-app.js) opens BEFORE the boot's loaders (the ping, the model list, the profile, the app
// list, the chats). On a slow or stuck link those took seconds each; offline the open came after the route probe and
// went Home after 15 s (plan case e). The open uses the app list remembered on this device.
// Rules (the "Must hold" of P2):
//  · only with a session on this device (pa_session) and a remembered account (pa_uid): a first run and a signed-out
//    boot open nothing early, so they go to setup or sign-in exactly as before;
//  · the app gets NOTHING from the broker until the sign-in is decided: the node answered the ping as this same
//    account, or it could not be reached at all (the offline sign-in of web/sw-client.js). Until then its requests
//    wait (gate); on a refused session or another account the app is closed and its waiting requests are dropped, so
//    no app shows data of a signed-out user;
//  · after the loaders, an app that is gone from the fresh list is closed and forgotten, as restore() does at launch;
//  · an update reload or a direct link (#open=) opens its own app after the loaders, as before: nothing early.
// deps: on() → the switch; token() → the session or ''; who() → the remembered uid or null; pending() → an update reload
// or a link will open an app; restore() → PALastApp.restore(); front() → {u,s} of the app in #fr or null; uid() → UID;
// listed(u,s) → in the app list now; forget(); home(); leave() → close the app view (no loaders); signedIn() → after
// sign-in: the owner's bar of the app; frames() → the broker's records of the app pages now (held ones too); after() → re-push the app's prefs (profile, models, own bar now known);
// promote(s) → the app list's most-recent order (openApp skipped it: the profile was not loaded yet).
function makeBootFirst(d){
  let run=null, opened=null, decided=false, ok=false, redo=false, who=null, openGate=null;
  const refused=new WeakSet();   // the frame records of the app closed by a refused sign-in: their pages get nothing more
  const gateP=new Promise((r)=>{ openGate=r; });
  // At the very start of the boot, before ensureToken. → true when an early open was tried.
  function start(){
    if(!d.on()||!d.token()||!(who=d.who())||d.pending()) return false;
    run=Promise.resolve().then(()=>d.restore()).then((yes)=>{ opened=yes?d.front():null; },
      ()=>{ opened=null; /* restore never rejects (web/last-app.js); a fault reads as "nothing opened", Home stays */ });
    return true;
  }
  // ensureToken's ping answered p: true (the node's yes), 'offline' (no node), false (refused). → a Promise, or null
  // when nothing was opened early (switch off: ensureToken goes on at once, as before).
  function settled(p){
    if(!run) return null;
    return run.then(()=>{
      ok=p==='offline'||(p===true&&d.uid()===who);
      const mine=opened&&sameFront();
      if(!ok&&mine){ d.leave(); redo=true; }   // the app view closes now, before the sign-in dialog; restore() runs after sign-in, as before
      if(!ok) for(const r of d.frames()) refused.add(r);   // a page held while it leaves would still be answered, maybe with the next account's token
      decided=true; openGate(ok);
      if(ok&&mine) d.signedIn();
    });
  }
  const sameFront=()=>{ const f=d.front(); return !!(f&&opened&&f.u===opened.u&&f.s===opened.s); };
  // The broker asks this before it answers a request of the page in frame record rec. null: nothing to wait for
  // (switch off, or decided); a Promise<bool> while the sign-in is undecided; false for a page closed by a refusal.
  function gate(rec){ if(rec&&refused.has(rec)) return Promise.resolve(false); return !run||decided?null:gateP; }
  // After the loaders. → Promise. The app list is the node's now (or the remembered one offline).
  async function after(){
    if(!run) return;
    await run;
    if(!ok||!opened||!sameFront()) return;
    if(!d.listed(opened.u,opened.s)){ d.forget(); d.home(); return; }   // gone (deleted, unshared): Home, forgotten
    if(opened.u===d.uid()) d.promote(opened.s);
    d.after();
  }
  // The boot's own restore() after the loaders runs only when nothing was tried early, or the early app was closed by
  // a refused sign-in (the user signed in again since). Never twice for one launch: restore() reads and clears the
  // crash mark, and a second call would open the app the first one kept closed (NO CRASH LOOP, web/last-app.js).
  const needsRestore=()=>!run||redo;
  const opening=()=>!!run&&!decided;   // the early open, before the ping answered: web/sw-client.js takes the srcdoc route then
  // The early app is on screen, signed in. The boot's update check then offers the newer build by its line and does not
  // reload: on origin/main the app opened just before that check and could not answer "idle" in time, so the line showed;
  // opened early it can, and a reload on a stuck link took the page away ~10 s later into the same cached build (review P2-1).
  const holds=()=>!!run&&decided&&ok&&sameFront();
  return {start,settled,gate,after,needsRestore,opening,holds,status:()=>({tried:!!run,opened:opened?opened.u+'/'+opened.s:'',decided,ok})};
}
// goHome's app-closing half without its loaders (web/index.html): a refused session must not ask the node for the app list
// and chats with that token. TODO(R4 seam): goHome is to call this when the boot block leaves index.html (R3).
function bootFirstLeave(){
  $('#frame').style.display='none'; $('#frame').classList.remove('peek','barin','ownbar'); barHide(); shellBehindApp(false);
  appFrameLeave(); if(typeof appHistoryLeft==='function') appHistoryLeft();
  PALastApp.running(false);   // this page's own "app on screen" mark: left, the restore after sign-in would read it as a crash
}
const PABootFirst=makeBootFirst({
  on:()=>PACacheFirst.bootFirst(),
  token:()=>T,
  who:()=>PASW.recall(SW_UID_KEY),
  pending:()=>{ let r=false; try{ r=!!sessionStorage.getItem(REOPEN_KEY); }catch(_){ r=false; /* blocked: no update reload was remembered either */ } return r||OPEN_LINK_RE.test(location.hash||''); },
  restore:()=>PALastApp.restore(),
  front:()=>{ const s=frameSlug(); return s&&$('#frame').style.display==='flex'?{u:frameUid(),s}:null; },
  uid:()=>UID,
  listed:(u,s)=>(PASW.recall(SW_APPS_KEY)||[]).some((x)=>x&&x.uid===u&&x.name===s),
  forget:()=>PALastApp.forget(),
  home:()=>goHome(),
  leave:bootFirstLeave,
  frames:()=>[appFrameRec($('#fr')),...appFramesHeld],
  signedIn:()=>{ if(typeof PAAppEdit!=='undefined') PAAppEdit.syncBar(frameUid()); },
  after:()=>sendAppPrefs(),
  promote:(s)=>promoteApp(s),
});
/* ══ PA_BOOT_FIRST_END ══ */
