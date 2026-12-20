/* ══ PA_APP_ORDER_BEGIN — web/app-order.js, inlined into the shell at its marker (web/shell-parts.json); lib/app-order.mjs
   runs the same file in Node, so the node moves an opened app exactly as the shell does (R3). ══ */
// MOST RECENTLY OPENED FIRST（最近打开的排在前面）. ME.appOrder is the ONE order of a member's own apps: the home's three
// large cards are its head (web/home-v2.js layout) and the ▲/▼ menu writes it too. Owner 2026-12-18, after using the
// Journal: "is it supposed to be on the top apps?" An open used to PUT this tab's WHOLE list 400 ms later, so
//  · a reload or close inside those 400 ms lost the open (the timer died with the page);
//  · a failed PUT was swallowed, and the next boot read the old order back;
//  · another tab or device holding an older list wrote it back over the open;
//  · an open before the profile arrived sent [that app] alone and wiped the rest of the order.
// Now an open sends only WHICH apps opened ({appOpened:[slug,…]}, oldest first) and a ▲/▼ move only WHICH app went
// before which ({appMove:[a,b]}, with {appFresh} for shownOrder); the node applies both to ITS list with the functions below and answers the result. Until the
// node confirms, each open stays on this device with its own number (q) and is laid over ME.appOrder (order()), so a
// reload still shows it first, and the next boot or open sends it again (R5). An answer drops exactly the opens it carried.
// An open that a ▲/▼ move carries stays on the device as well until the node answers that move (held, makeAppOpened).
function mruOrder(name,current){ return [name,...(Array.isArray(current)?current:[]).filter((n)=>n!==name)]; }
// Opens laid over an order, oldest first. Sending the same opens twice gives the same order (a retry is harmless).
function applyOpened(order,opened){ return (Array.isArray(opened)?opened:[]).reduce((o,s)=>mruOrder(s,o),Array.isArray(order)?order:[]); }
// A ▲/▼ move [a,b]: a goes directly before b on the node's own list, so a tab's older list never comes back. Both must be
// on the list (the node first adds its own apps missing from it, lib/app-order.mjs nextAppOrder); else it is unchanged.
function applyMove(order,mv){
  const o=Array.isArray(order)?order:[], [a,b]=Array.isArray(mv)?mv:[];
  if(a===b||!o.includes(a)||!o.includes(b)) return o;
  const r=o.filter((s)=>s!==a); r.splice(r.indexOf(b),0,a); return r;
}
// THE ORDER SHOWN, one rule for the shell's drawer and the node's ▲/▼ (R3): the order the user SEES when they press is the
// order the move applies to. own: the member's own apps in listing order; fresh: the apps this device shows as new (created,
// never opened), in shown order. Fresh apps missing from the order come first, then the order (own apps only, each once),
// then own apps never ordered (old, never opened) in listing order. A fresh app already in the order keeps its place there.
// After a move the node stores this whole list, so every app involved, fresh ones too, keeps the place it was moved to.
function shownOrder(order,own,fresh){
  const mine=new Set(Array.isArray(own)?own:[]), o=(Array.isArray(order)?order:[]).filter((s)=>mine.has(s)), has=new Set(o);
  const f=(Array.isArray(fresh)?fresh:[]).filter((s)=>mine.has(s)&&!has.has(s));
  return [...new Set([...f,...o,...mine])];
}
// ONE CARD PER APP（同一个应用只出现一次, owner 2026-12-18 "Hide duplicate"). The same app is the same SLUG: an app keeps its data
// in the VIEWER's data/<slug>/ (the broker's appData in web/index.html), so a shelf or family entry named like one of the
// member's own apps opens the very same notes, and only the own card is ordered and moved up by an open. Such an entry is
// not listed: on Home and in the ☰ drawer (loadApps) and in the node's family list (web.mjs GET /api/apps). /api/apps keeps
// the curated shelf entry itself, so a link to it (#open=shared/<slug>) and the last-app restore still open it.
// key: the field holding the slug ('name' in /api/apps, 'slug' in listFamilyApps). → the entries kept, in their order.
function shelfShown(ownNames,entries,key){
  const k=key||'name', mine=new Set(Array.isArray(ownNames)?ownNames:[]);
  return (Array.isArray(entries)?entries:[]).filter((a)=>!!a&&!mine.has(a[k]));
}
const APP_FRESH_MAX=200;   // = lib/app-order.mjs APP_ORDER_MAX: fresh apps are own apps, and the stored order holds at most those
const APP_OPENED_KEY='pa_app_opened';   // per device: {uid:[{s:slug,q:number},…]} opened but not yet confirmed by the node
const APP_OPENED_MAX=20;   // GUESSED: the home shows a head of three; older unconfirmed opens than this change nothing seen
const APP_OPENED_TIMEOUT_MS=10000;   // R19, GUESSED: a stuck PUT gives up; the open stays kept for the next try
// deps: uid(), recall(k)/remember(k,v) (PASW), put(body,signal) → Promise<Response>, order() → ME.appOrder,
// setOrder(list) → ME.appOrder=list, render() → the home again, guest() → true for a signed-out demo guest (PAHome.guest).
// A GUEST sends no order request at all and keeps no open: its home shows fixed cards (web/home-v2.js layout), so an order
// PUT only wrote a throwaway profile and re-rendered Home for nothing. A guest's ▲/▼ shows on this page only.
function makeAppOpened(d){
  const off=()=>!!(d.guest&&d.guest());
  // One PUT at a time from this tab (queue): the node applies opens and moves in the order they were made, and an open made
  // while a PUT is out goes with the next one. movesMade: a move shows its order at once, so an earlier answer is not taken.
  let lastQ=0, movesMade=0, chain=Promise.resolve();
  // held: the numbers (q) of the opens a move of THIS tab carries while that move's PUT is queued or out. Such an open
  // stays in the device store (a tab closed before the node answers loses no open: the next boot sends it), but this tab
  // neither shows it on top (the move's own list shows) nor sends it again. In memory only: a reload starts with none.
  const held=new Set();
  // stale: the opens of a FAILED move that a newer move followed. That newer move did not carry them, so sending them
  // after it would undo it: they stay held, leave the store when a newer move is answered, and are pending again only
  // when the newest move fails too (no move reached the node: nothing to undo).
  // TODO(R4): makeAppOpened is past 50 lines; seam: held + stale (which opens a move carries) into a maker of their own.
  const stale=new Set();
  const unstale=()=>{ stale.forEach((q)=>held.delete(q)); stale.clear(); };
  // The caller gets fn's own result or error; the chain only must not stay broken by it, hence the empty catch.
  const queue=(fn)=>{ const m=movesMade, p=chain.then(()=>fn(m)); chain=p.catch(()=>{}); return p; };
  const all=()=>{ const m=d.recall(APP_OPENED_KEY); return m&&typeof m==='object'&&!Array.isArray(m)?m:{}; };
  const ok=(e)=>e&&typeof e.s==='string'&&Number.isFinite(e.q);
  const kept=()=>{ const u=d.uid(), l=u?all()[u]:null; return Array.isArray(l)?l.filter(ok):[]; };   // every open in the store
  const pending=()=>kept().filter((e)=>!held.has(e.q));   // those no move of this tab carries
  const drop=(qs)=>keep(kept().filter((e)=>!qs.has(e.q)));
  const slugs=(l)=>l.map((e)=>e.s);
  function keep(list){ const u=d.uid(); if(!u) return; const m=all(); if(list.length) m[u]=list.slice(-APP_OPENED_MAX); else delete m[u]; d.remember(APP_OPENED_KEY,m); }
  // The order the home shows: the node's, with this device's unconfirmed opens on top.
  const order=()=>applyOpened(d.order(),slugs(pending()));
  // One PUT; settle() runs on success. m: movesMade when it was queued.
  async function put(body,settle,m){
    const r=await d.put(body,AbortSignal.timeout(APP_OPENED_TIMEOUT_MS));
    if(!r.ok) throw new Error('HTTP '+r.status);
    const j=await r.json(), before=JSON.stringify(order());
    settle();
    if(m===movesMade&&j&&Array.isArray(j.appOrder)) d.setOrder(j.appOrder);   // the node's list: other tabs' and devices' opens included
    if(JSON.stringify(order())!==before) d.render();
  }
  // An answer drops exactly the opens it carried (by q): an open made, or sent by another tab, meanwhile stays kept.
  // A send queued BEFORE a move (m!==movesMade) sends nothing: the opens made before that move go with the move, and an
  // open made after it has its own send, queued behind the move, so the node never gets it ahead of the move.
  const send=()=>queue(async(m)=>{
    const sent=off()||m!==movesMade?[]:pending(); if(!sent.length) return false;
    const qs=new Set(sent.map((e)=>e.q));
    // Silent on purpose (R5 c): the app itself opened fine; only its place on the home waits. The open is kept on this
    // device, shown first already (order()), and sent again by the next open or the next boot (PROFILE_READY).
    try{ await put({appOpened:slugs(sent)},()=>drop(qs),m); return true; }catch(_){ return false; }
  });
  function opened(slug){
    if(off()) return Promise.resolve(false);
    const now=kept(); lastQ=Math.max(Date.now(),lastQ+1,...now.map((e)=>e.q+1));
    keep([...now.filter((e)=>e.s!==slug),{s:slug,q:lastQ}]); return send();
  }
  // ▲/▼ (moveApp): a now sits directly above b in list, the tab's list after the move, shown at once and never sent (the
  // node keeps no client list). fresh: the apps shown as new, in shown order (shownOrder); the node uses them only to put
  // those own apps it has not ordered at the head of ITS list, where this drawer shows them. A move is a later, explicit
  // choice than any open, so the kept opens go out with it (the node applies them first) and are held from then on: this
  // tab does not resend them, so no later resend can undo the move. They leave the store only when the node has answered.
  function moved(a,b,list,fresh){
    if(off()){ d.setOrder(list); return Promise.resolve(false); }
    const was=pending(), f=(Array.isArray(fresh)?fresh:[]).slice(0,APP_FRESH_MAX), qs=new Set(was.map((e)=>e.q));
    const free=()=>qs.forEach((q)=>held.delete(q));
    qs.forEach((q)=>held.add(q)); movesMade++; d.setOrder(list);
    const body={appOpened:slugs(was),appMove:[a,b],...(f.length?{appFresh:f}:{})};
    return queue(async(m)=>{ try{ await put(body,()=>{ drop(new Set([...qs,...stale])); free(); unstale(); },m); return true; }catch(_){
      // Silent on purpose (R5 c), as main's ▲/▼ was: the move shows now and is lost at a reload, like any unsaved edit;
      // the opens it carried were never taken out of the store and are pending again, so the next send delivers them.
      // Not when a newer move was made meanwhile (m!==movesMade): then they wait for that move's answer (stale).
      if(m===movesMade){ free(); unstale(); } else qs.forEach((q)=>stale.add(q));
      return false; } });
  }
  return {order,opened,send,moved,pending:()=>slugs(pending())};   // pending(): the kept slugs, oldest first
}
/* ══ PA_APP_ORDER_END ══ */
