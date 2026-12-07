// The ONE close policy for every shell ⋯ popover（外壳弹出菜单的唯一关闭规则, R3）: the chat list's,
// the drawer app row's, and the open app's ⋯ (#frameMenu, web/app-edit.js). Inlined by
// lib/shellhtml.mjs at PA_POPOVER_JS, ahead of index.html's own script.
// A menu closes on ANY of (owner 2026-11-24: "when the app bar retracts, every menu anchored to it closes"):
//   · a pointerdown OUTSIDE it (capture phase; its click is swallowed, so the first outside tap only closes the
//     menu and the drawer under it stays open). A tap INSIDE runs its item — a pointerdown there never removes it.
//   · a tap inside the app frame: PA (web/broker.inline.html) posts {pa:'shell',type:'tap'} from every app,
//     because a default-prevented touch there (the Journal pad) moves no focus the shell could see.
//   · the shell window losing focus (the classic iframe-click tell, and a tab switch).
//   · Escape, which hands focus back to the ⋯ that opened it.
//   · its anchor going away: detached, hidden, or moved off screen (the app bar sliding up, the drawer
//     closing, the app changing). Checked every MENU_WATCH_MS; barHide() also closes at once.
// While a menu anchored in the app bar is open the bar does not hide itself (menuInBar(), index.html).
// #hmenu (home ⋯, web/home-v2.js) is a fixed element with its own close; #pubSheet is a sheet with ✕.
const MENU_WATCH_MS=150;
let _menuOutside=null, _menuAnchor=null, _menuWatch=0, _menuArmedAt=0;
const MENU_SEL='.cmenu-pop:not(#hmenu):not(#pubSheet)';
function menuOpen(){ return !!document.querySelector(MENU_SEL); }
function menuInBar(){ return menuOpen()&&!!_menuAnchor&&!!_menuAnchor.closest('#frame .bar'); }
function anchorGone(a){
  if(!a.isConnected) return true;
  const r=a.getBoundingClientRect(); if(!r.width&&!r.height) return true;   // display:none on it or a parent
  const x=r.left+r.width/2, y=r.top+r.height/2;
  if(y<0||y>innerHeight||x<0||x>innerWidth) return true;   // slid or scrolled off screen
  // Scrolled out of a clipping parent (the drawer's list under its header) while still on screen.
  for(let p=a.parentElement;p&&p!==document.body;p=p.parentElement){
    const cs=getComputedStyle(p); if(!/(auto|scroll|hidden|clip)/.test(cs.overflowY+' '+cs.overflowX)) continue;
    const q=p.getBoundingClientRect(); if(y<q.top||y>q.bottom||x<q.left||x>q.right) return true;
  }
  return false;
}
function menuKey(e){ if(e.key==='Escape'&&menuOpen()){ e.preventDefault(); e.stopImmediatePropagation(); closeMenuPop(true); } }   // one Escape closes one layer
// A keyboard Enter / Space on an outside control (a click with no press, detail 0) closes the menu and does only that.
function menuKeyClick(ev){ if(ev.timeStamp<_menuArmedAt||ev.detail!==0||ev.target.closest('.cmenu-pop')) return; ev.stopPropagation(); ev.preventDefault(); closeMenuPop(); }
function menuBlur(){ closeMenuPop(); }
// The click that follows the closing pointerdown is swallowed, so it never reaches what is underneath (the drawer
// backdrop's close, a row that would open): the first outside tap only closes the menu. The swallower lives until
// that press's click, or — for a tap that sends no click (iOS, plain element) — until the next press begins, a
// click elsewhere, or SWALLOW_MAX_MS as a last bound (a press held longer than that is a deliberate one).
const SWALLOW_MAX_MS=5000;
function swallowClick(at){
  let t=0;
  const eat=(ev)=>{ if(ev.target===at||at.contains(ev.target)||ev.target.contains(at)){ ev.stopPropagation(); ev.preventDefault(); } done(); };
  const next=()=>done();
  const done=()=>{ clearTimeout(t); document.removeEventListener('click',eat,true); removeEventListener('pointerup',arm,true); removeEventListener('pointercancel',arm,true); };
  // A new press ends it, but only after this press is over (its pointerup), so the press itself never does.
  // pointercancel too: a touch that became a scroll sends no pointerup and no click.
  const arm=()=>{ removeEventListener('pointerup',arm,true); removeEventListener('pointercancel',arm,true); document.addEventListener('pointerdown',next,{capture:true,once:true}); };
  document.addEventListener('click',eat,true); addEventListener('pointerup',arm,true); addEventListener('pointercancel',arm,true);
  t=setTimeout(done,SWALLOW_MAX_MS);
}
function closeMenuPop(refocus){
  document.querySelectorAll(MENU_SEL).forEach((m)=>m.remove());
  if(_menuOutside){ document.removeEventListener('pointerdown',_menuOutside,true); document.removeEventListener('click',menuKeyClick,true); _menuOutside=null; }
  clearInterval(_menuWatch); _menuWatch=0;
  removeEventListener('keydown',menuKey,true); removeEventListener('blur',menuBlur);
  const a=_menuAnchor; _menuAnchor=null;
  if(refocus&&a&&a.isConnected&&!anchorGone(a)) a.focus();
}
// anchor: the control that opened the menu (its ⋯); without one only the anchor checks are skipped.
function armMenuPop(anchor){
  _menuAnchor=anchor||null;
  // iOS Safari fires no click for a tap on a plain element (a title, text): the outside tap is seen at pointerdown.
  // Armed AT ONCE, not on a 0ms timer: on a busy device a quick outside tap landed before the timer ran and
  // was lost (CI flake v5.37.2, #appMenu on iPhone). The press that opened the menu is older than the
  // arming, so it is told apart by its timeStamp, not by waiting.
  _menuArmedAt=performance.now();
  _menuOutside=(ev)=>{ if(ev.timeStamp<_menuArmedAt||ev.button>0||ev.target.closest('.cmenu-pop')) return; ev.stopPropagation(); closeMenuPop(); swallowClick(ev.target); };   // primary button / touch / pen only
  document.addEventListener('pointerdown',_menuOutside,true); document.addEventListener('click',menuKeyClick,true);
  addEventListener('keydown',menuKey,true); addEventListener('blur',menuBlur);
  if(_menuAnchor) _menuWatch=setInterval(()=>{ if(_menuAnchor&&anchorGone(_menuAnchor)) closeMenuPop(); },MENU_WATCH_MS);
}
// placeMenu: the ONE anchoring for every anchored menu (owner 2026-11-25: "the menu is too far away from the 3 dots").
// Default (a ⋯ menu): it opens MENU_GAP below its ⋯ with its right edge on the ⋯'s right edge, clamped MENU_EDGE
// inside the window; one that would run off the bottom opens ABOVE its ⋯ instead. opt {align:'left', above:true,
// edge}: a composer chip's menu (the shell model chooser, owner 2026-12-06: "the menu all the way left") opens ABOVE
// its chip with its LEFT edge on the chip's, clamped `edge` inside the window, and below only when there is no room
// above. A position:absolute menu (#hmenu, inside the home header) gets the same window spot, measured from its
// offset parent.
const MENU_GAP=6, MENU_EDGE=8, CHIP_MENU_EDGE=16;   // CHIP_MENU_EDGE: a composer chip's menu keeps the phone's 16px side gutter
function placeMenu(m,a,opt){
  opt=opt||m._paOpt||{}; const edge=opt.edge||MENU_EDGE;
  m.style.maxWidth=(innerWidth-2*edge)+'px';   // measured at its natural width (up to the window), then anchored so its left edge stays inside
  m.style.left='0'; m.style.right='auto';   // a re-place (a line that arrived later) measures unconstrained: at the old spot shrink-to-fit capped it at the room left of its ⋯, so a wider menu ran past the left edge (menu-anchor-e2e, 390)
  const st=m.scrollTop; m.style.maxHeight=''; m.style.overflowY='';   // measured at its natural height first, like its width; st: a re-place keeps where the user scrolled to
  const r=a.getBoundingClientRect(); let q=m.getBoundingClientRect();
  // 比窗口高的菜单在窗口内滚动 · A menu taller than the window (a long model list, a short landscape window) is capped to the room between the two edges and scrolls; without the cap its bottom rows ran off the screen and could not be reached.
  const room=innerHeight-2*edge; if(q.height>room){ m.style.maxHeight=room+'px'; m.style.overflowY='auto'; m.scrollTop=st; q=m.getBoundingClientRect(); }
  const below=r.bottom+MENU_GAP, above=r.top-MENU_GAP-q.height;
  let top;
  if(opt.above) top=above>=edge?above:Math.min(below,Math.max(edge,innerHeight-edge-q.height));
  else{ top=below; if(top+q.height>innerHeight-edge) top=Math.max(edge,above); }
  const op=getComputedStyle(m).position==='fixed'?null:m.offsetParent;
  const o=op?op.getBoundingClientRect():{top:0,left:0,right:innerWidth};
  m.style.top=(top-o.top)+'px';
  if(opt.align==='left'){ const left=Math.max(edge,Math.min(r.left,innerWidth-edge-q.width)); m.style.left=(left-o.left)+'px'; }
  else{ const right=Math.min(innerWidth-edge,Math.max(r.right,q.width+edge)); m.style.left='auto'; m.style.right=(o.right-right)+'px'; }
  m._paAnchor=a; m._paOpt=opt;   // web/publish.js showState places it again when a later line widens it
  // Any later change of its size (an Undo row, a Publish state line, a share line) places it again: one rule for every late line.
  if(!m._paRO&&typeof ResizeObserver==='function'){ m._paRO=new ResizeObserver(()=>{ if(m.isConnected&&!m.hidden&&m._paAnchor&&m._paAnchor.isConnected) placeMenu(m,m._paAnchor); }); m._paRO.observe(m); }
}
// Leaving or changing the app (goHome, openApp) closes every popover AND the Publish sheet: neither belongs to the next page.
// _popGen: a reply that arrives after the user moved on (a slow Publish preview) must not open a sheet then.
let _popGen=0; function popGen(){ return _popGen; }
function closeAllPops(){ _popGen++; closeMenuPop(); const s=document.getElementById('pubSheet'); if(s) s.remove(); }
// The Publish sheet (web/publish.js) has ✕ · Close; Escape closes it too.
addEventListener('keydown',(e)=>{ const s=document.getElementById('pubSheet'); if(e.key==='Escape'&&s&&!menuOpen()) s.remove(); });
// The app bar's own popovers: a ⋯ menu anchored in it, and its Aa (web/home-look.js). barHide() closes them;
// the bar's clock waits while one is open (index.html barIdleEnd).
function barMenuOpen(){ return menuInBar()||!!document.querySelector('#frame .bar [aria-expanded="true"]'); }
function closeBarMenus(){ if(menuInBar()) closeMenuPop(); if(typeof PAHomeLook!=='undefined') PAHomeLook.closeAa(); }
// A tap inside the app is an outside tap for every shell popover over it.
addEventListener('message',(e)=>{ const fr=document.getElementById('fr');
  if(e.data&&e.data.pa==='shell'&&e.data.type==='tap'&&fr&&e.source===fr.contentWindow){ closeMenuPop(); if(typeof PAHomeLook!=='undefined') PAHomeLook.closeAa(); } });
