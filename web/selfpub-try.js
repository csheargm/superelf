// PASelfPubTry — 试用 · Try it: the owner uses an unpublished core change full screen, and publishes it from
// there: try first, then Publish (docs/adr/0049 §5). Opened by the 试用 · Try it under the reply or in the
// details sheet (web/selfpub.js), owner only; the server checks again (lib/selfpub/routes.mjs: 403 for anyone
// else, and Publish refused until Try it opened this very tree). The page is the change's own shell with sample
// data, in a frame with sandbox="allow-scripts" and NO allow-same-origin: an opaque origin, so its code cannot
// read this page's session or cookies, and its CSP lets it talk only to the fake API (lib/selfpub/try.mjs).
const PASelfPubTry=(()=>{
  // The page is the agent's code and fills the screen: it could draw a fake sign-in. What is typed there could leave
  // (WebRTC, DNS prefetch: outside the CSP, docs/adr/0049), so the banner says not to (R13, GPT review).
  const BANNER=['预览 — 示例数据，服务器改动不显示；不要在这里输入密码','Preview — sample data; server changes not shown. Never type a password here'];
  const CLOSE='关闭预览 · Close preview', PUB='发布 · Publish', INFO='详情 · Details', TRY=['试用','Try it'];   // TRY: the one label, the chat's and the sheet's (web/selfpub.js, R3)
  const t=(p)=>(window.PALang?PALang.t(p):p.join(' · '));
  const isOwner=()=>typeof ROLE!=='undefined'&&ROLE==='owner';
  const button=()=>isOwner()?'<button type="button" data-sp="try" id="spTry" class="plain" style="min-height:44px;padding:8px 18px;border-radius:22px;border:1px solid var(--accent,#0f6355);color:var(--accent,#0f6355);background:none">'+esc(t(TRY))+'</button>':'';
  let closeMsg='', back=null, pending=null, now={};   // pending: { id, tree, opts, done } while a link is being made; now: the open preview's opts
  // opts: { tree: the verified tree, current() → still wanted, publish: offer 发布 · Publish, onPublish(), onDetails(), issues: [one line each] }.
  // → true: shown (or already open); false: the owner moved on meanwhile; a string: why it could not open.
  function open(id,opts={}){
    id=String(id);
    const v=document.getElementById('spTryView');
    const tree=String(opts.tree||'');   // the verified tree the link is for: an Update gives a new one with the same files (docs/adr/0050)
    if(v&&v.dataset.id===id&&v.dataset.tree===tree){ now=opts; v.querySelector('#spTryClose').focus({preventScroll:true}); return Promise.resolve(true); }   // already open: a second tap never reloads what the owner did in it (nightly 2026-11-28); its buttons act for the latest tap
    if(pending&&pending.id===id&&pending.tree===tree){ pending.opts=opts; return pending.done; }   // a tap while the link is on its way: one request, the latest tap's options; never a link for the tree before an Update (nightly 2026-11-29)
    if(window.PATips&&window.PATips.current()) window.PATips.hide();
    const me={ id, tree, opts }; pending=me;
    me.done=fetchLink(id,tree).then((j)=>{
      if(pending===me) pending=null;
      if(me.opts.current&&!me.opts.current()) return false;   // the owner moved on while the link was made: open nothing, say nothing (GPT review)
      if(typeof j==='string') return j;
      show(id,tree,j,me.opts); return true; });
    return me.done;
  }
  async function fetchLink(id,tree){   // tree: the server refuses a link for any other (SNAPSHOT_CHANGED), never one under the wrong checks
    let j;
    try{ const r=await api('/api/selfpub/'+encodeURIComponent(id)+'/try',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tree})}); j=await r.json(); }
    catch(e){ return '无法打开预览 · Could not open the preview: '+((e&&e.message)||''); }
    return j&&typeof j.url==='string'&&j.url.startsWith('/selfpub-try/')?j:((j&&j.error)||'无法打开预览 · Could not open the preview');
  }
  const BTN='flex:none;min-height:44px;padding:6px 16px;border-radius:22px;font:inherit;font-weight:600;cursor:pointer';
  function show(id,tree,j,opts){
    close();
    back=document.activeElement;
    const v=document.createElement('div'); v.id='spTryView'; v.dataset.id=String(id); v.dataset.tree=tree; v.setAttribute('role','dialog'); v.setAttribute('aria-modal','true'); v.setAttribute('aria-label','预览 · Preview');
    v.style.cssText='position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;background:var(--bg,#fff)';
    v.innerHTML='<div id="spTryBar" style="flex:none;padding:calc(env(safe-area-inset-top,0px) + 2px) 4px 6px 12px;background:var(--accent,#0f6355);color:#fff;font-size:13px;line-height:1.3">'
      +'<div style="display:flex;align-items:center;gap:8px"><span id="spTryBanner" style="flex:1 1 auto;min-width:0;overflow-wrap:anywhere"></span>'
      +'<button type="button" id="spTryClose" style="flex:none;width:44px;height:44px;border:0;background:none;color:inherit;font-size:18px;padding:0;cursor:pointer">✕</button></div>'
      +((opts.issues||[]).length?'<div id="spTryIssues" style="padding:2px 0 4px">'+opts.issues.map(l=>'<div class="sp-issue" style="overflow-wrap:anywhere">· '+esc(l)+'</div>').join('')+'</div>':'')   // what still stands before Publish, one line each (lib/selfpub/verify.mjs outstandingIssues)
      +'<div id="spTryActs" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">'
      +(opts.publish?`<button type="button" id="spTryPub" style="${BTN};border:0;background:#fff;color:var(--accent,#0f6355)"></button>`:'')
      +`<button type="button" id="spTryInfo" style="${BTN};border:0;background:none;color:inherit;font-weight:400;text-decoration:underline"></button></div></div>`
      +'<iframe id="spTryFrame" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="" title="预览 · Preview" style="flex:1 1 auto;min-height:0;width:100%;border:0;display:block;background:#fff"></iframe>';
    v.querySelector('#spTryBanner').textContent=t(BANNER);
    now=opts;
    const pub=v.querySelector('#spTryPub'); if(pub){ pub.textContent=PUB; pub.disabled=true; pub.onclick=()=>now.onPublish&&now.onPublish(); }   // enabled once the page has loaded: the server counts Try it only then (lib/selfpub/try.mjs)
    const info=v.querySelector('#spTryInfo'); info.textContent=INFO; info.onclick=()=>{ const o=now; close(); if(o.onDetails) o.onDetails(); };
    const x=v.querySelector('#spTryClose'); x.setAttribute('aria-label',CLOSE); x.title=CLOSE; x.onclick=close;
    v.onkeydown=(e)=>{ if(e.key==='Escape'){ e.stopPropagation(); close(); } };   // focus on the bar; inside the frame, the page asks (below)
    closeMsg=typeof j.closeMsg==='string'?j.closeMsg:'';
    const pv=v.querySelector('#spTryFrame'); pv.onload=()=>{ if(pub) pub.disabled=false; };   // the wrapper and the page in it, both loaded
    pv.src=j.url;   // set after the sandbox attribute: the page never loads unsandboxed
    document.body.appendChild(v);
    // A modal over everything: the page behind is inert, so a shell tip whose control is now covered leaves
    // (PATips counts an inert anchor as off screen) and focus cannot wander behind the preview.
    for(const el of document.body.children) if(el!==v&&!el.inert&&!el.classList.contains('pat-tip')){ el.inert=true; behind.push(el); }
    if(window.PATips&&window.PATips.current()) window.PATips.hide();
    x.focus({preventScroll:true});
  }
  // Escape pressed INSIDE the preview never reaches the overlay: the page's trusted preamble posts closeMsg
  // (lib/selfpub/preview-page.mjs). Only from the preview's own frames — the wrapper or the page in it (a
  // cross-origin window's frames[0] is readable) — and all it can do is close the preview.
  addEventListener('message',(e)=>{
    const fr=document.getElementById('spTryFrame'), w=fr&&fr.contentWindow;
    if(!w||!closeMsg||!e.data||e.data.type!==closeMsg) return;
    let page=null; try{ page=w[0]||null; }catch{ page=null; /* not loaded yet: only the wrapper can be the sender */ }
    if(e.source===w||(page&&e.source===page)) close();
  });
  const behind=[];
  function close(){ const v=document.getElementById('spTryView'); if(!v) return; v.remove(); closeMsg='';
    for(const el of behind.splice(0)) el.inert=false;
    const b=back&&back.isConnected?back:document.getElementById('spTry'); back=null; if(b&&b.focus) b.focus({preventScroll:true}); }
  return { button, open, close, t, BANNER, TRY };
})();
