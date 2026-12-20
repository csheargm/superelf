// PABuiltinTake — 换成最新内置版 · Use the latest built-in version, the shell half (server: lib/builtin-take.mjs).
// Inlined at the PA_BUILTIN_TAKE_JS marker (lib/shellhtml.mjs SHELL_PARTS), after PAAppEdit, whose ⋯ menu it joins.
// An app the user changed (改这个应用 · Change this app) no longer follows releases: the start-up update keeps their page.
// When the server says this app's page is the user's own and a built-in page exists (GET /api/apps/<slug>/builtin → offer,
// with the installed page's hash), the open app's ⋯ shows ONE item; a tap asks in the shell's ONE confirm surface (askConfirm, #actConfirm: an app page cannot reach or script it),
// then the server keeps the current page as the undo copy and writes the built-in page; the app reloads in place
// (PAAppEdit.menuDone, as 撤销上次修改 · Undo last change does). One-time tip at the ⋯ the first time the item is available.
// The strings are the house style "中文 · English": PALang shows the chosen side (web/lang.js).
const PABuiltinTake=(()=>{
  const ITEM='换成最新内置版 · Use the latest built-in version';
  const TIP_KEY='tip:builtin-take';
  // Always true when offered (review N1): the page is the user's own, and a built-in one exists (not always newer).
  const TIP='这个应用有你自己的修改；点 ⋯ 可换成内置版，数据保留 · This app has your own changes: tap ⋯ to switch to the built-in version, your data stays';
  const ASK='换成最新内置版？你对这个应用页面的修改会被替换；你的数据（笔记、笔记本）都保留；点「撤销上次修改」可找回你的页面。 · Use the latest built-in version? Your own changes to this app\'s page are replaced. Your data (notes, notebooks) is kept. "Undo last change" brings your page back.';
  const DONE='已换成最新内置版，数据都在；「撤销上次修改」可找回你的页面 · Now on the latest built-in version, data kept; "Undo last change" brings your page back';
  const OK='换上 · Use it', FAIL='没能换成内置版 · Could not use the built-in version: ';
  // GUESSED: the offer is one hash of one page (a few ms on the node); the take copies one app folder. Past these the
  // menu simply has no item, or the user is told the take failed (R5, R19).
  const ASK_MS=3000, TAKE_MS=15000;
  const url=(slug)=>'/api/apps/'+encodeURIComponent(slug)+'/builtin';
  const mine=(slug)=>frameSlug()===slug&&frameUid()===UID;
  // → the installed page's hash when offered (the POST names it, so a stale confirm cannot replace a newer page), '' when
  // not offered, null when the node did not answer.
  async function offered(slug){
    try{ const r=await api(url(slug),{signal:AbortSignal.timeout(ASK_MS)}); if(!r.ok) return null; const j=await r.json(); return j&&j.ok&&j.offer&&typeof j.have==='string'?j.have:''; }
    catch(_){ return null; /* offline, slow or refused: no item, and the app stays as it is */ }
  }
  // openApp → PAAppEdit.syncBar: the tip beside the ⋯, once per account (PATips keeps it seen).
  async function opened(slug){
    if(_SEEN.has(TIP_KEY)||!(await offered(slug))||!mine(slug)) return;
    const more=$('#fmore'); if(more&&more.style.display!=='none') PATipsShell.tip(TIP_KEY,'#fmore',TIP);
  }
  // The open app's ⋯ (PAAppEdit.frameMenu): the item joins the menu when the server offers it.
  function addTo(m,slug,anchor){
    offered(slug).then((have)=>{ if(!have||!m.isConnected||!mine(slug)||m.querySelector('#btItem')) return;
      const b=document.createElement('button'); b.dataset.a='builtin-take'; b.dataset.have=have; b.id='btItem'; b.textContent=ITEM;
      m.appendChild(b); placeMenu(m,anchor); });
  }
  let busy=false;   // one take at a time: a double tap must not ask twice
  async function take(slug,have){
    if(busy) return; busy=true;
    try{
      if(!(await askConfirm(ASK,OK))) return;
      const r=await api(url(slug)+'?have='+encodeURIComponent(have||''),{method:'POST',signal:AbortSignal.timeout(TAKE_MS)});
      const j=await r.json().catch(()=>({}));
      if(!r.ok||!j.ok) throw new Error(j.error||('HTTP '+r.status));
      PAAppEdit.menuDone(slug,DONE,true);
    }
    catch(err){
      // Out of time is not "failed" (review N2): the server may still finish. Ask again; the node answers after the
      // take it is running, and no offer at all now means the page is the built-in one: the take went through.
      if(err&&err.name==='TimeoutError'&&(await offered(slug))==='') PAAppEdit.menuDone(slug,DONE,true);
      else PAAppEdit.shout(FAIL+((err&&err.message)||''));
    }
    finally{ busy=false; }
  }
  return {addTo,take,opened,ITEM};
})();
