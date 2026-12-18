/* ══ PA_APP_ORDER_BEGIN — web/app-order.js, inlined into the shell at its marker (web/shell-parts.json); lib/app-order.mjs
   runs the same file in Node, so the node moves an opened app exactly as the shell does (R3). ══ */
// MOST RECENTLY OPENED FIRST（最近打开的排在前面）. ME.appOrder is the ONE order of a member's own apps: the home's three
// large cards are its head (web/home-v2.js layout) and the ▲/▼ menu writes it too. Owner 2026-12-18, after using the
// Journal: "is it supposed to be on the top apps?" An open used to PUT this tab's WHOLE list 400 ms later, so
//  · a reload or close inside those 400 ms lost the open (the timer died with the page);
//  · a failed PUT was swallowed, and the next boot read the old order back;
//  · another tab or device holding an older list wrote it back over the open;
//  · an open before the profile arrived sent [that app] alone and wiped the rest of the order.
// Now an open sends only WHICH apps opened ({appOpened:[slug,…]}, oldest first); the node lays them over ITS list with
// applyOpened below and answers the result. Until the node confirms, the opens stay on this device and are laid over
// ME.appOrder (order()), so a reload still shows them first, and the next boot or open sends them again (R5).
function mruOrder(name,current){ return [name,...(Array.isArray(current)?current:[]).filter((n)=>n!==name)]; }
// Opens laid over an order, oldest first. Sending the same opens twice gives the same order (a retry is harmless).
function applyOpened(order,opened){ return (Array.isArray(opened)?opened:[]).reduce((o,s)=>mruOrder(s,o),Array.isArray(order)?order:[]); }
const APP_OPENED_KEY='pa_app_opened';   // per device: {uid:[slug,…]} opened but not yet confirmed by the node
const APP_OPENED_MAX=20;   // GUESSED: the home shows a head of three; older unconfirmed opens than this change nothing seen
const APP_OPENED_TIMEOUT_MS=10000;   // R19, GUESSED: a stuck PUT gives up; the open stays kept for the next try
// deps: uid(), recall(k)/remember(k,v) (PASW), put(body,signal) → Promise<Response>, order() → ME.appOrder,
// setOrder(list) → ME.appOrder=list, render() → the home again.
function makeAppOpened(d){
  const all=()=>{ const m=d.recall(APP_OPENED_KEY); return m&&typeof m==='object'&&!Array.isArray(m)?m:{}; };
  const pending=()=>{ const u=d.uid(), l=u?all()[u]:null; return Array.isArray(l)?l.filter((s)=>typeof s==='string'):[]; };
  function keep(list){ const u=d.uid(); if(!u) return; const m=all(); if(list.length) m[u]=list.slice(-APP_OPENED_MAX); else delete m[u]; d.remember(APP_OPENED_KEY,m); }
  // The order the home shows: the node's, with this device's unconfirmed opens on top.
  const order=()=>applyOpened(d.order(),pending());
  async function send(){
    const sent=pending(); if(!sent.length) return false;
    try{
      const r=await d.put({appOpened:sent},AbortSignal.timeout(APP_OPENED_TIMEOUT_MS));
      if(!r.ok) throw new Error('HTTP '+r.status);
      const j=await r.json(), now=pending(), before=JSON.stringify(order());
      keep(sent.every((s,i)=>now[i]===s)?now.slice(sent.length):now);   // reordered meanwhile: kept whole, the next send is harmless
      if(j&&Array.isArray(j.appOrder)) d.setOrder(j.appOrder);   // the node's list: another tab's or device's opens included
      if(JSON.stringify(order())!==before) d.render();
      return true;
    }catch(_){
      // Silent on purpose (R5 c): the app itself opened fine; only its place on the home waits. The open is kept on this
      // device, shown first already (order()), and sent again by the next open or the next boot (PROFILE_READY below).
      return false;
    }
  }
  function opened(slug){ keep([...pending().filter((s)=>s!==slug),slug]); return send(); }
  return {order,opened,send,pending};
}
/* ══ PA_APP_ORDER_END ══ */
