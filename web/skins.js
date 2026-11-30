/* PASkin（外观皮肤）— the shell's skin picker: 清透 Classic / 童趣 Kids / 少年 Teen / 青春 Young / 商务 Pro (owner
   2026-11-28: "a few UI styles for kids, teenagers, young adults and professionals, to make superelf fun").
   A skin is only a data-skin attribute on <html>: the palettes live in web/theme-tokens.css (the shell AND every app
   page carry it), the home's own gradients in web/skin-home.css. Classic = no attribute = today's look.
   The choice is kept on THIS device (localStorage pa_skin: a child's iPad and a parent's phone may differ) and applied
   the moment this script runs. An app page is a sandboxed, opaque-origin frame the shell cannot script, so the skin
   reaches it in {pa:'prefs', skin} (web/index.html sendAppPrefs → web.mjs PA_PREFS_SNIPPET sets the attribute).
   The picker is a row of buttons in Settings (#skinRow, web/settings-dialog.html): a tap applies at once and is NOT
   part of the Save form. Its first-use tip sits beside the row (ADR 0030). */
const PASkin=(()=>{
  const KEY='pa_skin', TIP='tip:skins';
  const TIP_TEXT='新：点一个皮肤，马上换外观；点「清透」换回 · New: tap a skin to change the look; Classic goes back';
  // sw: [background, accent], the button's little preview dot
  const SKINS=[
    {id:'classic',zh:'清透',en:'Classic',sw:['#f5f6f8','#0062d1']},
    {id:'kids',zh:'童趣',en:'Kids',sw:['#fff6e0','#c2255c']},
    {id:'teen',zh:'少年',en:'Teen',sw:['#12081f','#ff7ad9']},
    {id:'young',zh:'青春',en:'Young',sw:['#eefaf6','#00796b']},
    {id:'pro',zh:'商务',en:'Pro',sw:['#eceff3','#1f3a5f']},
  ];
  const ids=SKINS.map((s)=>s.id);
  const valid=(v)=>ids.includes(v)?v:'classic';
  function stored(){ try{ return valid(localStorage.getItem(KEY)); }catch(_){ return 'classic'; /* blocked storage: the default look */ } }
  let cur=stored();
  function paintDoc(){ const r=document.documentElement; if(cur==='classic') r.removeAttribute('data-skin'); else r.setAttribute('data-skin',cur); }
  function paintRow(){ const row=document.getElementById('skinRow'); if(!row) return;
    for(const b of row.querySelectorAll('button[data-skin]')) b.setAttribute('aria-pressed',String(b.dataset.skin===cur)); }
  function apply(id){ cur=valid(id); paintDoc(); paintRow();
    if(typeof sendAppPrefs==='function') sendAppPrefs(false); }   // the open app follows now (web/index.html)
  function set(id){ if(!ids.includes(id)) return false;
    try{ localStorage.setItem(KEY,id); }catch(_){ /* blocked storage: the skin still applies for this visit (stated in the row's label: this device only) */ }
    apply(id); return true; }
  function build(row){
    row.innerHTML=SKINS.map((s)=>`<button type="button" class="plain skin-b" data-skin="${s.id}" aria-pressed="false" aria-label="${s.zh} · ${s.en}"><i aria-hidden="true" style="background:${s.sw[0]};--sw:${s.sw[1]}"></i><b>${s.zh}</b><span>${s.en}</span></button>`).join('');
    row.addEventListener('click',(e)=>{ const b=e.target.closest('button[data-skin]'); if(b) set(b.dataset.skin); });
  }
  function mount(){
    const row=document.getElementById('skinRow'); if(row&&!row.dataset.built){ row.dataset.built='1'; build(row); }
    paintRow();
    // Another tab on this browser chose: follow it.
    addEventListener('storage',(e)=>{ if(e.key===KEY) apply(e.newValue); });
    // _SEEN / PATipsShell (web/settings.js, web/tips-store.js) are defined later in the shell script.
    document.addEventListener('DOMContentLoaded',()=>{ if(!_SEEN.has(TIP)) PATipsShell.tip(TIP,'#skinRow',TIP_TEXT); });
  }
  paintDoc();   // now, before the first paint of the home
  return {set,current:()=>cur,list:()=>ids.slice(),mount};
})();
