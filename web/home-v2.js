/* PAHome（主页）— the "ask-first" home (approved mockup C layout + B style): greeting, the ask box as
   the centrepiece, a "Start here" row of 3 gradient tiles, then a dock of compact app tiles. No app
   is shown twice. Also the header's ⋯ menu (Apps & chats, Aa, refresh, settings, workspace) and the
   signed-in avatar. Kept out of web/index.html (over the R4 budget); pure helpers are exported for
   test/home-v2.test.mjs. Colours: web/home-v2.css on the shared tokens (web/theme-tokens.css).
   - guest: a demo visitor with no sign-in (lib/demo-boot.mjs PADemoAuth with no session).
   - hidden slugs: demo config demo.home_hide (lib/demo-boot.mjs passes it as PADemoAuth.conf.hide). */
const PAHome=(function(){
  const MORE_TIP='tip:home-more', SIGNIN_EVENT='pa-demo-signin';   // = DEMO_SIGNIN_EVENT (index.html), lib/demo-boot.mjs SIGNIN_EVENT
  // The ONE language setting (web/lang.js PALang): a [中文, English] pair → the chosen side, or both.
  const lang=()=>(window.PALang?PALang.get():'both');
  const L=(p)=>(window.PALang?PALang.t(p):(p[0]&&p[1]?p[0]+' · '+p[1]:p[0]||p[1]));
  const T={
    // A guest (signed out) can open and use the apps; AI — asking and building apps — needs sign-in (lib/demo-auth.mjs DEMO_SIGNIN).
    guestHi:['嗨，','欢迎来到 superelf！','Hi — welcome to superelf'],
    welcome:['这是演示版 · 点任一应用就能试用','This is the demo — open any app to try it.'],   // what works now; the sign-in line (keep) says what signing in adds
    keep:['登录后可做自己的应用并保存','Sign in to build your own apps and keep your work'],
    phGuest:['登录后可以问我，或让我做应用','Sign in to ask me or build an app'], phGuestShort:['登录后问我或做应用','Sign in to ask or build'],
    makeGuest:['登录做应用','Sign in to build'],
    phMember:['问我，或让我做一个应用','Ask anything, or create an app'],
    make:['做个应用','Make an app'], starter:['帮我做一个应用，它能','Make me an app that '],
    more:'更多应用 · More apps', shelf:'家庭书架 · Family shelf',
    tip:'新：字号、刷新和设置都在这里 · New: text size, refresh and settings are here',
  };
  // Built-in apps installed before their titles became bilingual keep their old meta.json (the
  // updater only replaces index.html, lib/builtin-app-update.mjs). Their old titles map here.
  const OLD_TITLES={'Biblical Values':['圣经价值观','Biblical Values'],'Longevity':['长寿','Longevity'],'Productivity Hub':['效率中心','Productivity Hub'],
    'Tasks':['待办','Tasks'],'Diabetes':['糖尿病','Diabetes'],'Allergy & Pollen 花粉':['花粉','Allergy & Pollen'],'Bible 圣经':['圣经','Bible'],
    'Journal 手写':['手写','Journal'],'Sunday Study 主日查经':['主日查经','Sunday Study']};
  const CJK=/[　-〿㐀-鿿＀-￯]/;
  // A title → [中文, English]. Mixed titles split into their CJK and Latin runs; one-language titles keep one line.
  function label(title){
    const t=String(title||'').trim(); if(Object.hasOwn(OLD_TITLES,t)) return OLD_TITLES[t];   // own keys only: a title like "constructor" is a title
    if(!CJK.test(t)) return [t,''];
    const zh=(t.match(/[　-〿㐀-鿿＀-￯·]+/g)||[]).join('').replace(/^·|·$/g,'').trim();
    const en=t.replace(/[　-〿㐀-鿿＀-￯]+/g,' ').replace(/\s*·\s*/g,' ').replace(/\s+/g,' ').trim();
    return en?[zh,en]:[zh,''];
  }
  // Which apps go where. own: the member's apps, already in most-used order (index.html sortBySavedOrder).
  // No open history yet (a new account): the familiar starters lead instead of folder order.
  const FIRST=['bible','notes','tasks'];
  function layout(own,shelf,{guest,hide,mru}){
    const hidden=new Set(hide||[]); const keep=(a)=>!hidden.has(a.name);
    const mine=(own||[]).filter(keep), by=(n)=>mine.find((a)=>a.name===n);
    let start;
    if(guest){ start=[by('bible'),by('notes')].filter(Boolean).map((a)=>({app:a})); start.push({make:true,signin:true}); }   // a guest's build tile opens sign-in
    else { const used=new Set(mru||[]), seen=mine.filter((a)=>used.has(a.name));   // most-used first, then the starters, then the rest
      const lead=[...seen,...FIRST.map(by).filter((a)=>a&&!used.has(a.name)),...mine.filter((a)=>!used.has(a.name)&&!FIRST.includes(a.name))];
      start=lead.slice(0,3).map((a)=>({app:a})); }
    if(!start.length) start=[{make:true,signin:!!guest}];
    const used=new Set(start.filter((s)=>s.app).map((s)=>s.app.name));
    return {start,dock:mine.filter((a)=>!used.has(a.name)),shelf:(shelf||[]).filter(keep)};
  }
  // Today's chips: the open-task count and other live app faces (no extra request: they ride /api/apps).
  function chips(own){
    const out=[];
    for(const a of own||[]){ const f=a.face; if(!f||!f.value) continue;
      if(a.name==='tasks') out.unshift({app:a,zh:`${f.value} 件待办`,en:`${f.value} tasks`});
      else { const [zh,en]=label(a.title); const v=String(f.value), ve=CJK.test(v)?'':' '+v;   // a 中文 value (周日) stays on the 中文 side only
        out.push({app:a,zh:`${zh||en} ${v}`,en:en&&zh?en+ve:''}); }
    }
    return out.slice(0,3);
  }
  const GRADS=['g1','g2','g3'];
  const dockIcon=(a)=>{ const {icon,color}=PAIcons.appIcon(a); return `<span class="dk-ic" style="--c:${color}">${PAIcons.svg(icon)}</span>`; };
  const updDot=(a,esc)=>a.hasUpdate?`<span class="update-dot" data-update="${esc(a.name)}" data-title="${esc(a.title)}" title="有新版本 · Update available"></span>`:'';
  const name2=(zh,en,esc)=>lang()!=='both'?esc(L([zh,en])):`${esc(zh||en)}${zh&&en?`<small>${esc(en)}</small>`:''}`;
  // A tile's two lines: both languages, or the chosen one alone.
  const two=(zh,en,esc)=>lang()!=='both'?`<span class="zh">${esc(L([zh,en]))}</span>`:`<span class="zh">${esc(zh||en)}</span>${zh&&en?`<span class="en">${esc(en)}</span>`:''}`;
  function tileHtml(s,i,uid,esc){
    if(s.make){ const p=s.signin?T.makeGuest:T.make; return `<button type="button" class="st g3" ${s.signin?'data-signin':'data-make'}>${PAIcons.svg('spark')}${two(p[0],p[1],(x)=>x)}</button>`; }
    const a=s.app, [zh,en]=label(a.title);
    return `<button type="button" class="st ${GRADS[i%3]} ecard" data-eu="${esc(uid)}" data-es="${esc(a.name)}" data-et="${esc(a.title)}">${updDot(a,esc)}${PAIcons.svg(PAIcons.appIcon(a).icon)}${two(zh,en,esc)}</button>`;
  }
  function dockHtml(lay,uid,esc){
    const card=(u,a,badge)=>{ const [zh,en]=label(a.title);
      return `<div class="ecard dk" tabindex="0" role="button" data-eu="${esc(u)}" data-es="${esc(a.name)}" data-et="${esc(a.title)}" title="${esc(a.desc||a.title)}">${dockIcon(a)}${updDot(a,esc)}<b>${name2(zh,en,esc)}</b>${badge||''}</div>`; };
    const badge=(a)=>a.fromFamily?`<button class="plain" data-fget="${esc(a.uid)}" data-fslug="${esc(a.name)}">获取 · Get</button>`:'';
    return lay.dock.map((a)=>card(uid,a,'')).join('')
      +(lay.shelf.length?`<div class="grid-sep">${T.shelf}</div>`+lay.shelf.map((a)=>card(a.uid,a,badge(a))).join(''):'');
  }
  const guest=()=>!!(window.PADemoAuth&&!(PADemoAuth.session&&PADemoAuth.session()));
  const hideList=()=>{ const h=window.PADemoAuth&&PADemoAuth.conf&&PADemoAuth.conf.hide; return Array.isArray(h)?h:[]; };
  let NAME='', LAST=null;
  const $=(s)=>document.querySelector(s);
  // A language flip re-draws the home from the last data (no request): PALang.on → rerender.
  function rerender(){ if(LAST) render(LAST); }
  function hello(g,esc){ const l=lang(), [gz,ge]=PAHomeLook.greeting(), [dz,de]=PAHomeLook.dateLine();
    if(g) return l==='en'?`<span class="grad">${T.guestHi[2]}</span>`:`${T.guestHi[0]}<span class="grad">${T.guestHi[1]}</span>${l==='both'?`<span class="en">${T.guestHi[2]}</span>`:''}`;
    const nm=`<span class="grad" data-pa-lang-skip>${esc(NAME||'')}</span>`;   // the person's name: data, never switched or hidden (PALang)
    if(l==='en') return `${esc(ge)}, ${nm}<span class="en">${esc(de)}</span>`;
    if(l==='zh') return `${esc(gz)}，${nm}<span class="en pa-keep">${esc(dz)}</span>`;
    return `${esc(gz)}，${nm}<span class="en">${esc(ge)} · ${esc(dz)} · ${esc(de)}</span>`; }
  function render(args){
    LAST=args; const {own,shelf,uid,esc,mru}=args;
    const g=guest(), lay=layout(own,shelf,{guest:g,hide:hideList(),mru:mru||[]});   // mru: savedAppOrder() from loadApps (web/app-order.js)
    $('#hHello').innerHTML=hello(g,esc);
    $('#hChips').innerHTML=g?'':chips(own).map((c)=>`<button type="button" class="chip-t" data-eu="${esc(uid)}" data-es="${esc(c.app.name)}" data-et="${esc(c.app.title)}">${esc(lang()==='en'?c.en||c.zh:lang()==='zh'?c.zh:c.zh+(c.en?' · '+c.en:''))}</button>`).join('');
    $('#hWelcome').hidden=!g; $('#hKeep').hidden=!g;
    if(g){ const sub=(p)=>lang()==='both'?`${p[0]}<span class="en">${p[1]}</span>`:L(p);   // T's own words only (no markup): safe as HTML
      $('#hWelcome').innerHTML=sub(T.welcome); $('#hKeep').querySelector('a').textContent=L(T.keep); }
    const ph=g?T.phGuest:T.phMember, sh=g?T.phGuestShort:ph;   // phone: the short line, so the ring never cuts it
    const phl=(p)=>lang()==='both'?`${p[0]}<small>${p[1]}</small>`:L(p);
    $('#hPh').innerHTML=`<span class="ph-l">${phl(ph)}</span><span class="ph-s">${phl(sh)}</span>`; PH_LABEL=L(ph); if(docked) $('#box').setAttribute('aria-label',PH_LABEL);
    $('#hStart').innerHTML=lay.start.map((s,i)=>tileHtml(s,i,uid,esc)).join('');
    $('#hDockHead').hidden=!(lay.dock.length||lay.shelf.length);
    $('#eApps').innerHTML=dockHtml(lay,uid,esc);
    const n=document.getElementById('demoNotice'); $('#hNotice').textContent=n?n.textContent:'';
    syncHeader();
    return lay;
  }
  function setName(n){ NAME=String(n||''); syncHeader(); }
  function syncHeader(){
    const av=$('#hAvatar'); if(!av) return;
    const g=guest(), sbIn=!!(window.PADemoAuth&&!g); av.hidden=g||(!NAME&&!sbIn); av.textContent=NAME?[...NAME][0].toUpperCase():(sbIn?'我':'');   // a signed-in demo visitor with no name still sees the account, not a blank header
  }
  // The ONE composer: while the home shows, the chat's own input row (#frow: attach, #box, send) sits in the
  // ask ring, so every send path, attachment and test stays the shell's own. Its chat placeholder comes back on leave.
  let docked=false, anchor=null, chipAnchor=null, chatPh='', PH_LABEL='';
  function dockInput(on){
    const row=$('#frow'), box=$('#box'); if(!row||!box||on===docked) return;
    if(!anchor){ anchor=document.createComment('frow'); row.after(anchor); }
    const att=$('#chips'); if(att&&!chipAnchor){ chipAnchor=document.createComment('chips'); att.after(chipAnchor); }   // attachment chips go with the row, or they hide in #f

    docked=on;
    // Moving a node drops its focus: a user already typing (boot docks the row after sign-in) lost the caret and Enter did nothing.
    const typing=document.activeElement===box, sel=typing?[box.selectionStart,box.selectionEnd]:null;
    if(on){ chatPh=box.placeholder; box.placeholder=' '; if(PH_LABEL) box.setAttribute('aria-label',PH_LABEL); $('#homeForm').prepend(row); if(att) $('#homeForm').after(att); }
    else { box.placeholder=chatPh; box.removeAttribute('aria-label'); anchor.before(row); if(att) chipAnchor.before(att); }
    if(typing){ box.focus(); box.setSelectionRange(sel[0],sel[1]); }
  }
  function startMake(){ const i=$('#box'); i.value=lang()==='en'?T.starter[1]:T.starter[0]; i.focus(); i.setSelectionRange(i.value.length,i.value.length); i.dispatchEvent(new Event('input')); }
  function closeMore(){ const m=$('#hmenu'); if(m&&!m.hidden){ m.hidden=true; $('#hmore').setAttribute('aria-expanded','false'); } }
  function bind(){
    $('#hmore').onclick=(e)=>{ e.stopPropagation(); const m=$('#hmenu'); m.hidden=!m.hidden; if(!m.hidden) placeMenu(m,$('#hmore')); $('#hmore').setAttribute('aria-expanded',String(!m.hidden)); };   // the press on ⋯ also closes its tip (PATips)
    $('#hmenu').addEventListener('click',(e)=>{ if(e.target.closest('button')&&!e.target.closest('.aa,#langSw')) closeMore(); });   // the language row (#langSw) keeps the menu open: it re-labels in place
    // pointerdown as well as click: iOS Safari sends no click for a tap on plain text, so the menu stayed (web/popover.js).
    for(const ev of ['pointerdown','click']) document.addEventListener(ev,(e)=>{ if(!e.target.closest('#hmenu,#hmore')) closeMore(); },true);   // + click: a keyboard Enter outside
    document.addEventListener('keydown',(e)=>{ if(e.key==='Escape'&&!$('#hmenu').hidden){ closeMore(); $('#hmore').focus(); } });
    $('#hAvatar').onclick=()=>$('#settings').click();
    $('#homeForm').onsubmit=(e)=>{ e.preventDefault(); submitSend(); };   // Enter in #box, as #f does
    $('#hKeep').querySelector('a').onclick=(e)=>{ e.preventDefault(); dispatchEvent(new Event(SIGNIN_EVENT)); };
    const open=(e)=>{ if(e.target.closest('[data-make]')){ startMake(); return; }
      if(e.target.closest('[data-signin]')){ dispatchEvent(new Event(SIGNIN_EVENT)); return; }
      const dot=e.target.closest('.update-dot'); if(dot){ e.stopPropagation(); showUpdateSheet(dot.dataset.update,dot.dataset.title); return; }
      const c=e.target.closest('[data-es]'); if(c) openApp(c.dataset.eu,c.dataset.es,c.dataset.et); };
    $('#hStart').onclick=open; $('#hChips').onclick=open;
    // Dock tiles are divs (they hold a Get button): Enter / Space opens them like a click.
    $('#eApps').addEventListener('keydown',(e)=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches('.ecard.dk')){ e.preventDefault(); e.target.click(); } });
    // After the whole shell script ran: _SEEN (web/settings.js) exists only then, and the demo's Sign in
    // (lib/demo-boot.mjs) has landed beside ⚙, now inside ⋯ — bring it to the header.
    document.addEventListener('DOMContentLoaded',()=>{
      if(!_SEEN.has(MORE_TIP)) PATipsShell.tip(MORE_TIP,'#hmore',T.tip);   // the ONE tip mechanism (✕, Escape, outside tap); an old device-only dismissal still counts
      const s=$('#demoSignin'); if(s){ s.classList.add('h-signin'); $('#hmore').before(s); } syncHeader(); });
  }
  return {label,layout,chips,render,rerender,setName,bind,startMake,dockInput,guest,T};
})();
