/* PALangSwitch（语言切换）— the shell's ONE language control: a row in the home header's ⋯ menu, right after
   Text size (owner 2026-11-27: the v5.38 drawer-foot switch was not found). The row names the OTHER language
   ("中文" in English, "English" in 中文); a tap switches to it, live, and the menu stays open re-labelled.
   PALang (web/lang.js) applies the choice; this file keeps it on the ACCOUNT (profile.lang, so the iPhone and the
   iPad match) and tells the rest of the shell: the home re-draws, the open app frame gets {pa:'prefs', lang} at once.
   A refused account write keeps the choice on this device and says so (R5 b); the device also notes it as
   UNSAVED, so a reload keeps it (over the account's older choice) and retries the save until one succeeds. Two tabs:
   the newest choice wins (a tab whose older save lands last saves the newer one again, kept UNSAVED till it does). Kept out of web/index.html
   (over the R4 budget). Its first-use tip points at the ⋯ button (ADR 0030, ADR 0048). */
const PALangSwitch=(()=>{
  const TIP='tip:lang-switch';
  const TIP_TEXT='新：在右上角的 ⋯ 菜单里切换语言 · New: switch the language in the ⋯ menu';   // ⋯ mid-sentence: at the end it read as cut-off text
  const OTHER={zh:'English',en:'中文'};   // the row's label: the language a tap switches TO
  const TOAST_MS=3000;
  // localStorage {u, l, n}: a choice made here by account u (UID) that its account has not taken yet. n names the
  // tap, so only THAT tap's save clears it (en → zh → en: the first en save never clears the last one's mark);
  // u keeps it from ever being saved onto another account signed in on this browser without a sign-out.
  const UNSAVED='pa_lang_unsaved';
  let taps=0; const mine=new Set();   // the tap ids made in THIS tab (another tab shares the mark through localStorage)
  const tapId=()=>Date.now()+'-'+(++taps)+'-'+Math.random().toString(36).slice(2,8);   // random part: two tabs' first taps in one millisecond never share an id (GPT review)
  const who=()=>String((typeof UID!=='undefined'&&UID)||'');   // web/index.html's signed-in account id
  function unsaved(){ try{ const v=JSON.parse(localStorage.getItem(UNSAVED)||'null');
    return v&&(v.l==='zh'||v.l==='en')&&typeof v.n==='string'&&typeof v.u==='string'?v:null; }
    catch(_){ return null; /* blocked storage, or an older plain mark: nothing pending, the account choice applies (fromProfile clears it) */ } }
  function mark(m){ try{ if(m) localStorage.setItem(UNSAVED,JSON.stringify(m)); else localStorage.removeItem(UNSAVED); }catch(_){ /* blocked storage: PALang.set kept nothing either; the toast says where it was kept */ } }
  let btn=null;
  function toast(msg){ const t=document.getElementById('fsToast'); if(!t) return; t.textContent=msg; t.classList.add('on'); setTimeout(()=>t.classList.remove('on'),TOAST_MS); }
  function paint(){ if(!btn) return; const to=PALang.choice()==='zh'?'en':'zh';
    const l=btn.querySelector('.hm-l'); l.textContent=OTHER[PALang.choice()]; l.lang=to==='zh'?'zh-CN':'en'; }
  // Saves run one at a time, in tap order, so the account ends on the LAST tap (a slow first PUT can't win).
  let saving=Promise.resolve();
  function save(l,n){ saving=saving.then(()=>put(l,n)); return saving; }
  async function put(l,n){
    try{ const r=await api('/api/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({lang:l})});
      if(!r.ok) throw new Error('HTTP '+r.status);
      if(ME&&typeof ME==='object') ME.lang=l;
      const m=unsaved(); if(m&&m.n===n) mark(null);   // a later tap still unsaved stays marked
      else if(m&&!mine.has(m.n)){ if(m.u===who()) save(m.l,m.n); }   // another tab's newer choice, maybe saved before ours landed: save it again (never another account's, GPT review)
      else if(!m){ const s=PALang.stored(); if(s&&s!==l){ const k={u:who(),l:s,n:tapId()}; mine.add(k.n); mark(k); save(k.l,k.n); } } }   // another tab's newer choice was saved and cleared, then ours reverted it: pending again until re-saved. No stored choice (blocked storage reads ''): nothing newer, and '' would CLEAR the account's language
    catch(e){ if(typeof n==='string'&&!unsaved()&&PALang.stored()===l) mark({u:who(),l,n});   // the newest choice failed with its mark already cleared (another tab's success meanwhile): pending again (nightly 2026-11-30)
      toast('只保存在本设备 · Saved on this device only ('+((e&&e.message)||'offline')+')'); }   // visible, not swallowed (R5 b)
  }
  function choose(l){ if(!PALang.set(l)) return; const n=tapId(); mine.add(n); mark({u:who(),l,n}); paint(); save(l,n); }   // marked BEFORE the save: a reload mid-save keeps it
  function mount(){
    btn=document.getElementById('langSw'); if(!btn||btn.dataset.bound) return; btn.dataset.bound='1';
    btn.onclick=()=>choose(PALang.choice()==='zh'?'en':'zh');
    PALang.pairClass('en');   // the shell's <b>中文</b><span class="en">English</span> pairs follow the choice too
    PALang.on(()=>{ paint(); try{ PAHome.rerender(); }finally{ sendAppPrefs(false); } });
    paint();
    // Another tab chose: this tab follows (the newest choice on this browser is the one shown, and re-saved above).
    // Only if still the stored one: a late event carries an older choice, and applying it would write it back (GPT review).
    addEventListener('storage',(e)=>{ if(e.key===PALang.KEY&&e.newValue&&e.newValue===PALang.stored()&&PALang.set(e.newValue)) paint(); });
    // After the whole shell script ran: PATipsShell (web/tips-store.js) is defined below this file.
    document.addEventListener('DOMContentLoaded',()=>PATipsShell.tip(TIP,'#hmore',TIP_TEXT));
  }
  // The account's choice wins over this device's copy (a choice made on the iPad reaches the iPhone).
  // An account with no choice yet (a loaded profile: it has a role) adopts a choice made on this device before
  // sign-in. Sign-out clears the device copy (web/index.html logout), so a shared browser never hands one
  // account's choice to the next.
  // A choice this device could not save yet wins over the account's (older) one, and is saved again.
  function fromProfile(){ if(!ME||typeof ME!=='object') return paint();
    let u=unsaved(); if(!u||u.u!==who()||u.l!==PALang.stored()||u.l===ME.lang){ mark(null); u=null; }   // none, another account's, stale, or the account has it now
    if(u) save(u.l,u.n);
    else if(ME.lang==='zh'||ME.lang==='en') PALang.set(ME.lang);
    else if(ME.role&&PALang.stored()) save(PALang.stored());
    paint(); }
  return {mount,fromProfile,choose,UNSAVED};
})();
