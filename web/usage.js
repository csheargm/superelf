/* ── 使用记录 · The owner's usage counter, the shell's half (docs/adr/0052, lib/usage-routes.mjs). ──
   Reports COUNTS ONLY: which app (or '' = home) came to the front, and how many seconds it stayed there
   while the page was visible. Never text, a URL or anything an app holds. Owner only (the server checks
   again and answers anyone else 403). Sent with fetch keepalive, which survives pagehide and, unlike
   sendBeacon, carries the Authorization header. Hooks: PAUsage.start() at boot, PAUsage.at(slug) from
   appHistoryOpened / appHistoryLeft (web/app-frame.js). Inlined at PA_USAGE_JS (web/shell-parts.json). The owner reads the counts in Settings → Activity log
   (usageViewHtml below, called by web/activity-log.js): no new button or screen. */
const PAUsage=(()=>{
  const FLUSH_MS=5*60*1000;      // a long stay is reported every 5 min, so a crashed tab loses little
  const MIN_SECONDS=1;
  let cur=null, since=0, timer=0;   // cur: the slug in front ('' = home); null = not counting (signed out / not the owner)
  const on=()=>typeof ROLE!=='undefined'&&ROLE==='owner'&&!!T&&!window.PADemoAuth;
  function post(body){
    if(!on()) return;
    fetch(API_BASE+'/api/usage',{method:'POST',keepalive:true,headers:{'content-type':'application/json',authorization:'Bearer '+T},body:JSON.stringify(body)})
      .catch(()=>{ /* counts only: a lost report is a few uncounted seconds, never a user-facing failure (R5: deliberate) */ });
  }
  function flush(){
    if(cur===null||!since) return;
    const s=Math.round((Date.now()-since)/1000); since=Date.now();
    if(s>=MIN_SECONDS) post({k:'time',app:cur,s});
  }
  function at(slug){
    if(!on()) return;
    flush(); cur=String(slug||''); since=document.visibilityState==='visible'?Date.now():0;
    if(since) post({k:'open',app:cur});
  }
  function start(){
    if(!on()||timer) return;
    timer=setInterval(flush,FLUSH_MS);
    if(cur===null) at(typeof frameSlug==='function'&&frameSlug()||'');
  }
  document.addEventListener('visibilitychange',()=>{
    if(cur===null) return;
    if(document.visibilityState==='hidden'){ flush(); since=0; return; }
    since=Date.now(); post({k:'open',app:cur});
  });
  window.addEventListener('pagehide',()=>{ flush(); since=0; });
  return {start,at,flush};
})();
// 我的使用 · My usage: the compact read-only block at the top of the owner's Activity log. 中文 first.
const USAGE_LABELS={title:'我的使用 · My usage',week:'近 7 天 · Last 7 days',month:'近 30 天 · Last 30 days',top:'常用应用 · Top apps',
  none:'还没有记录 · Nothing counted yet',unreadable:'无法加载使用记录 · Could not load usage',
  privacy:'只记录次数和时长，不记录内容，90 天后删除 · Counts and minutes only, no content; deleted after 90 days.'};
const usageSpan=(x)=>`每天 ${x.perDay} 分钟，对话 ${x.chat} 次 · ${x.perDay} min/day, ${x.chat} chat turns`;
function usageBars(days){
  const week=days.slice(-7), max=Math.max(1,...week.map((d)=>d.minutes));
  return '<div class="usage-bars" style="display:flex;gap:4px;align-items:flex-end;height:64px;margin:6px 0">'+week.map((d)=>
    `<div style="flex:1;text-align:center;font-size:11px;color:var(--muted)"><div style="font-size:11px;color:var(--text)">${d.minutes}</div>`
    +`<div style="height:${Math.round(36*d.minutes/max)}px;min-height:2px;background:var(--accent);border-radius:3px"></div>${esc(d.day.slice(5).replace('-','/'))}</div>`).join('')+'</div>';
}
async function usageViewHtml(){
  let u=null;
  try{ const r=await api('/api/admin/usage'); if(!r.ok) throw new Error('HTTP '+r.status); u=await r.json(); }catch{ u=null; }   // shown as USAGE_LABELS.unreadable below (R5)
  const L=USAGE_LABELS, line=(k,v)=>`<div style="font-size:13px"><b>${k}</b>：${esc(v)}</div>`;
  const body=!u?`<p style="color:var(--danger)">${L.unreadable}</p>`:!u.top.length&&!u.month.chat&&!u.days.some((d)=>d.visits)?`<p style="color:var(--muted)">${L.none}</p>`
    :usageBars(u.days)+line(L.week,usageSpan(u.week))+line(L.month,usageSpan(u.month))
      +(u.top.length?line(L.top,u.top.map((a)=>`${a.slug} ${a.minutes} 分钟`).join('，')+' · '+u.top.map((a)=>`${a.slug} ${a.minutes} min`).join(', ')):'');
  return `<div class="usage-box" style="padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--line)"><b>${L.title}</b>${body}<small style="color:var(--muted)">${L.privacy}</small></div>`;
}
